import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { BillingPage, MessagesPage } from './BusinessPages';

const { get, post, toast } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('../lib/api', () => ({ api: { get, post } }));
vi.mock('../state/useAuth', () => ({
  useAuth: () => ({ state: { status: 'authenticated', user: { role: 'SUPER_ADMIN', permissions: [] } } }),
}));
vi.mock('../components/feedbackContext', () => ({ useFeedback: () => ({ ask: vi.fn(), toast }) }));

function CurrentLocation() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

describe('Billing ledger payment', () => {
  it('records payment against the selected charge and retains the filtered ledger', async () => {
    const url = '/billing?kind=RENT&outstanding=true&rentStatus=OVERDUE&period=2026-12';
    const resident = { _id: 'resident-1', fullName: 'Test Resident' };
    const first = { _id: 'charge-1', residentId: resident, kind: 'RENT', description: 'First rent charge', periodKey: '2026-12', dueAt: '2026-12-01', amountPaise: 900000, paidPaise: 0, balancePaise: 900000, rentStatus: 'OVERDUE' };
    const selected = { ...first, _id: 'charge-2', description: 'Second rent charge', balancePaise: 650000, paidPaise: 250000 };
    let ledgerCalls = 0;
    get.mockImplementation(async (path: string) => path === '/messages/inbox' ? { conversations: [] } : ++ledgerCalls === 1 ? { charges: [first, selected], total: 2, pages: 1 } : { charges: [first], total: 1, pages: 1 });
    post.mockResolvedValueOnce({ payment: { _id: 'payment-1' } });

    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><BillingPage /><CurrentLocation /></MemoryRouter></QueryClientProvider>);
    const row = await screen.findByRole('row', { name: /Second rent charge/ });
    fireEvent.click(within(row).getByRole('button', { name: 'Record payment' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText('Resident')).toHaveValue('Test Resident');
    expect((within(dialog).getByLabelText('Outstanding charge') as HTMLInputElement).value).toContain('Second rent charge');
    expect(within(dialog).getByLabelText('Amount received (₹)')).toHaveValue(6500);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Review payment' }));
    expect(within(dialog).getByText(/Allocate .* Second rent charge/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm and record' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(post).toHaveBeenCalledWith('/payments', expect.objectContaining({
      residentId: resident._id, amount: 6500, allocations: [{ chargeId: selected._id, amount: 6500 }],
    }));
    await waitFor(() => expect(screen.queryByText('Second rent charge')).not.toBeInTheDocument());
    expect(screen.getByText('First rent charge')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(url);
    expect(ledgerCalls).toBe(2);
    expect(toast).toHaveBeenCalledWith('Payment recorded successfully.');
  });
});

const conversation = { key: 'resident-1', residentId: 'resident-1', name: 'Test Resident', phone: '919999999999', sent: 3, submitted: 1, failed: 1, replies: 1, lastSentAt: '2026-12-02T12:00:00Z', chargeSent: { 'charge-1': 2 }, periodSent: {}, latest: { time: '2026-12-03T12:00:00Z', text: 'I will pay tomorrow', incoming: true } };

it('previews a reminder for the exact overdue charge and keeps the ledger open after submission', async () => {
  get.mockReset(); post.mockReset();
  const url = '/billing?kind=RENT&outstanding=true&rentStatus=OVERDUE&period=2026-12';
  get.mockImplementation(async (path: string) => path === '/messages/inbox' ? { conversations: [conversation] } : { charges: [{ _id: 'charge-1', residentId: { _id: 'resident-1', fullName: 'Test Resident' }, kind: 'RENT', description: 'Overdue rent', periodKey: '2026-12', dueAt: '2026-12-01', amountPaise: 900000, paidPaise: 0, balancePaise: 900000, rentStatus: 'OVERDUE' }], total: 1, pages: 1 });
  post.mockResolvedValueOnce({ message: { _id: 'reminder-1', message: 'Rent reminder preview', status: 'PREPARED' }, gupshupEligible: true, whatsappConsent: { status: 'OPTED_IN' }, previousReminder: { status: 'DELIVERED', at: '2026-12-02T12:00:00Z', sameCharge: true } });
  post.mockResolvedValueOnce({ message: { _id: 'reminder-1', message: 'Rent reminder preview', status: 'SUBMITTED' } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><BillingPage/><CurrentLocation/></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('3 sent \u00b7 1 pending')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remind' }));
  expect(await screen.findByText('Rent reminder preview')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/messages/prepare', expect.objectContaining({ residentId: 'resident-1', chargeId: 'charge-1', messageType: 'OVERDUE' }));
  expect(screen.getByRole('alert')).toHaveTextContent('A reminder was already sent for this charge or billing period');
  expect(screen.getByTestId('location')).toHaveTextContent(url);
  fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(toast).toHaveBeenCalledWith('Reminder submitted. Check Messages for delivery status.');
  expect(post).toHaveBeenCalledWith('/messages/reminder-1/send-gupshup', {});
  expect(screen.getByTestId('location')).toHaveTextContent(url);
  expect(screen.getByText('Overdue rent')).toBeInTheDocument();
});

it('loads a resident conversation and displays incoming replies and delivery counts', async () => {
  get.mockReset(); post.mockReset();
  get.mockImplementation(async (path: string) => path === '/messages/inbox' ? { conversations: [conversation] } : path.startsWith('/messages/thread?') ? { messages: [{ _id: 'draft', message: 'Draft preview only', status: 'PREPARED', createdAt: '2026-12-02T10:00:00Z' }, { _id: 'sent', message: 'Please pay rent', status: 'DELIVERED', messageType: 'RENT_REMINDER', sentAt: '2026-12-02T12:00:00Z' }], replies: [{ _id: 'reply', message: 'I will pay tomorrow', receivedAt: '2026-12-03T12:00:00Z' }], hasMore: false } : { consent: { status: 'OPTED_IN' } });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><MessagesPage/></MemoryRouter></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button', { name: /Test Resident/ }));
  expect(await screen.findByText('Please pay rent')).toBeInTheDocument();
  expect(screen.getByText('I will pay tomorrow', { exact: true })).toBeInTheDocument();
  expect(screen.getByText('DELIVERED')).toBeInTheDocument();
  expect(screen.getByText('Resident reply')).toBeInTheDocument();
  expect(screen.queryByText('Draft preview only')).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});

it('opens the message tracking page from an older deep link without preparing a reminder', async () => {
  get.mockReset(); post.mockReset();
  get.mockImplementation(async (path: string) => path === '/messages/inbox' ? { conversations: [conversation] } : { messages: [], replies: [], hasMore: false });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/messages?residentId=resident-1&messageType=OVERDUE&chargeId=charge-1']}><MessagesPage/></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText('No sent messages or replies yet.')).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'New reminder' }));
  expect(screen.getByRole('dialog', { name: 'Send payment reminder' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
});
