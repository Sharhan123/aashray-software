import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { BillingPage } from './BusinessPages';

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
    get.mockResolvedValueOnce({ charges: [first, selected], total: 2, pages: 1 });
    get.mockResolvedValueOnce({ charges: [first], total: 1, pages: 1 });
    post.mockResolvedValueOnce({ payment: { _id: 'payment-1' } });

    render(<MemoryRouter initialEntries={[url]}><BillingPage /><CurrentLocation /></MemoryRouter>);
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
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0]?.[0]).toEqual(get.mock.calls[1]?.[0]);
    expect(toast).toHaveBeenCalledWith('Payment recorded successfully.');
  });
});
