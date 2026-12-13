// happy-dom ships no IndexedDB, so Dexie needs a shim. This import must come
// before anything that pulls in '@/db/db'.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import i18n from '@/i18n';
import { ToastProvider } from '@/store/ToastContext';
import { ToastContainer } from '@/components/ui/Toast';
import { AccountScopeProvider } from '@/store/AccountScopeContext';
import { GoogleAuthProvider } from '@/store/GoogleAuthContext';
import { SettingsProvider } from '@/store/SettingsContext';
import { Dashboard } from '@/features/dashboard/Dashboard';
import { db } from '@/db/db';
import { currentMonth } from '@/lib/date';
import type { Account, Recurring as RecurringT, Transaction } from '@/types/models';

const account = (id: string, name: string): Account => ({
  id,
  name,
  type: 'courant',
  color: '#2B2823',
  icon: 'Wallet',
  openingBalance: 500,
  order: 0,
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
});

const rec = (id: string, label: string, over: Partial<RecurringT> = {}): RecurringT => ({
  id,
  accountId: 'acc-1',
  direction: 'expense',
  label,
  amount: 20,
  cadence: 'mensuel',
  icon: 'ShoppingCart',
  color: '#7C3AED',
  createdAt: '2026-01-01T00:00:00.000Z',
  history: [],
  ...over,
});

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <SettingsProvider>
        <ToastProvider>
          <GoogleAuthProvider>
            <AccountScopeProvider>
              <Dashboard />
            </AccountScopeProvider>
          </GoogleAuthProvider>
        </ToastProvider>
      </SettingsProvider>
    </MemoryRouter>,
  );

beforeEach(async () => {
  await i18n.changeLanguage('en');
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.accounts.add(account('acc-1', 'CIC Commun'));
});

afterEach(() => {
  vi.useRealTimers();
});

function LocationProbe() {
  const loc = useLocation();
  return <span data-testid="loc">{loc.pathname + loc.search}</span>;
}

const renderScoped = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <SettingsProvider>
        <ToastProvider>
          <GoogleAuthProvider>
            <AccountScopeProvider>
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/expenses" element={<LocationProbe />} />
                <Route path="/budget" element={<LocationProbe />} />
                <Route path="/recurring" element={<LocationProbe />} />
              </Routes>
            </AccountScopeProvider>
          </GoogleAuthProvider>
        </ToastProvider>
      </SettingsProvider>
    </MemoryRouter>,
  );

describe('leaving the dashboard keeps the selected account', () => {
  it('carries the scope through "See all" into the movements list', async () => {
    await db.transactions.add({
      id: 'tx-1',
      kind: 'expense',
      accountId: 'acc-1',
      amount: 12,
      date: '2026-07-20',
      createdAt: '2026-07-20T10:00:00.000Z',
      updatedAt: '2026-07-20T10:00:00.000Z',
    });
    const user = userEvent.setup();
    renderScoped('/?account=acc-1');

    await user.click(await screen.findByRole('button', { name: /see all/i }));

    // Selecting CIC Locatif then tapping See all must not land on All accounts.
    expect(screen.getByTestId('loc').textContent).toBe('/expenses?account=acc-1');
  });

  it('carries the scope into the recurring screen', async () => {
    await db.recurrings.add(rec('r-1', 'Loyer'));
    const user = userEvent.setup();
    renderScoped('/?account=acc-1');

    await user.click(await screen.findByRole('button', { name: /manage/i }));

    expect(screen.getByTestId('loc').textContent).toBe('/recurring?account=acc-1');
  });

  it('adds no query string when no account is selected', async () => {
    await db.transactions.add({
      id: 'tx-1',
      kind: 'expense',
      accountId: 'acc-1',
      amount: 12,
      date: '2026-07-20',
      createdAt: '2026-07-20T10:00:00.000Z',
      updatedAt: '2026-07-20T10:00:00.000Z',
    });
    const user = userEvent.setup();
    renderScoped('/');

    await user.click(await screen.findByRole('button', { name: /see all/i }));

    expect(screen.getByTestId('loc').textContent).toBe('/expenses');
  });
});

describe('Dashboard — To confirm section', () => {
  it('lists a template whose due day is still ahead of today', async () => {
    // Only Date is faked — faking the timer queue deadlocks Dexie.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 28, 10, 0, 0)); // 28 Jul 2026

    await db.recurrings.bulkAdd([
      rec('r-1', 'Carrefour Banque'), // no due day
      rec('r-2', 'Loyer', { dueDay: 30 }), // due in two days
      rec('r-3', 'EDF', { dueDay: 30 }),
    ]);

    renderDashboard();

    await waitFor(() => expect(screen.getByText('Carrefour Banque')).toBeInTheDocument());
    // The whole complaint: these two must not be filtered out for being ahead.
    expect(screen.getByText('Loyer')).toBeInTheDocument();
    expect(screen.getByText('EDF')).toBeInTheDocument();
  });

  it('leaves out only what is already confirmed for this month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 28, 10, 0, 0));

    await db.recurrings.bulkAdd([
      rec('r-1', 'Carrefour Banque'),
      rec('r-2', 'Loyer', {
        dueDay: 30,
        // Born in July: earlier months are not owed, so July is the only one.
        createdAt: '2026-07-01T00:00:00.000Z',
        history: [{ month: '2026-07', amount: 20, transactionId: 'tx-1' }],
      }),
    ]);

    renderDashboard();

    await waitFor(() => expect(screen.getByText('Carrefour Banque')).toBeInTheDocument());
    expect(screen.queryByText('Loyer')).not.toBeInTheDocument();
  });

  it('lists no bill from an account the user has scoped out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 28, 10, 0, 0));

    await db.accounts.add({ ...account('acc-2', 'Épargne'), order: 1 });
    await db.recurrings.bulkAdd([
      rec('r-1', 'Loyer'),
      rec('r-2', 'Assurance épargne', { accountId: 'acc-2' }),
    ]);

    // The hero and the list read the same scope: only CIC Commun is selected.
    renderScoped('/?account=acc-1');

    await waitFor(() => expect(screen.getByText('Loyer')).toBeInTheDocument());
    expect(screen.queryByText('Assurance épargne')).not.toBeInTheDocument();
  });
});

describe('Dashboard — logging a recurring the month can no longer hold', () => {
  const renderWithToasts = () =>
    render(
      <MemoryRouter>
        <SettingsProvider>
          <ToastProvider>
            <GoogleAuthProvider>
              <AccountScopeProvider>
                <Dashboard />
                <ToastContainer />
              </AccountScopeProvider>
            </GoogleAuthProvider>
          </ToastProvider>
        </SettingsProvider>
      </MemoryRouter>,
    );

  /**
   * A transaction the template owns but history does not name — what a
   * concurrent double-press leaves behind, and the one shape that still puts a
   * row in front of the ceiling. History being empty, the month reads unsettled,
   * so the row sits in "To confirm" and offers Log again. The same fixture the
   * Recurring screen's ceiling tests use.
   */
  const seedFullMonth = async () => {
    await db.transactions.add({
      id: 'tx-1', kind: 'expense', accountId: 'acc-1', amount: 20,
      date: '2026-08-05', recurringSourceId: 'r-1',
      createdAt: '2026-08-05T10:00:00.000Z', updatedAt: '2026-08-05T10:00:00.000Z',
    });
    await db.recurrings.add(
      rec('r-1', 'Loyer', { createdAt: '2026-08-01T00:00:00.000Z', dueDay: 15 }),
    );
  };

  const pressLog = async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole('button', { name: /log/i }));
    await user.click(await screen.findByRole('button', { name: /^confirm$/i }));
  };

  it('says the month is full instead of claiming a transaction was recorded', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 28, 10, 0, 0)); // 28 Aug 2026

    await seedFullMonth();
    renderWithToasts();
    await waitFor(() => expect(screen.getByText('Loyer')).toBeInTheDocument());

    await pressLog();

    await waitFor(() =>
      expect(screen.getByText(/already holds an entry/i)).toBeInTheDocument(),
    );
    // It is the pay cycle that is full, not the calendar month.
    expect(screen.getByText(/pay cycle already holds an entry/i)).toBeInTheDocument();
    expect(screen.queryByText(/this month/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Transaction recorded')).not.toBeInTheDocument();
  });

  it('records no second transaction', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 28, 10, 0, 0));

    await seedFullMonth();
    renderWithToasts();
    await waitFor(() => expect(screen.getByText('Loyer')).toBeInTheDocument());

    await pressLog();

    await waitFor(async () => expect(await db.transactions.count()).toBe(1));
  });

  it('still confirms, and says so, when the month has room', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 28, 10, 0, 0));

    await db.recurrings.add(
      rec('r-1', 'Loyer', { createdAt: '2026-08-01T00:00:00.000Z', dueDay: 15 }),
    );
    renderWithToasts();
    await waitFor(() => expect(screen.getByText('Loyer')).toBeInTheDocument());

    await pressLog();

    await waitFor(() => expect(screen.getByText('Transaction recorded')).toBeInTheDocument());
    expect(await db.transactions.count()).toBe(1);
  });
});


// Paid on the 26th, the salary that lands in August is September's money. The
// month already spent behind it came out of July's pay, so charging it against
// the salary the moment it is logged reads as "over by a month's spending" —
// the whole point of the budget month following payday instead of the calendar.
describe('Dashboard — the budget month follows payday', () => {
  const tx = (over: Partial<Transaction> & Pick<Transaction, 'id' | 'amount' | 'date'>): Transaction => ({
    kind: 'expense',
    accountId: 'acc-1',
    createdAt: `${over.date}T10:00:00.000Z`,
    updatedAt: `${over.date}T10:00:00.000Z`,
    ...over,
  });

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026, salary in

    await db.recurrings.bulkAdd([
      rec('r-sal', 'Salary', {
        direction: 'income',
        amount: 2900,
        dueDay: 26,
        history: [
          { month: '2026-08', amount: 2900, transactionId: 'tx-sal', occurrence: '2026-08-26' },
        ],
      }),
      rec('r-rent', 'Loyer', { amount: 900, dueDay: 5 }),
    ]);
    await db.transactions.bulkAdd([
      tx({ id: 'tx-old', amount: 2050, date: '2026-08-10' }), // lived on July's pay
      // Only an income of type Salaire opens a pay cycle — the template's due day does not.
      tx({
        id: 'tx-sal',
        kind: 'income',
        amount: 2900,
        date: '2026-08-26',
        incomeType: 'Salaire',
        recurringSourceId: 'r-sal',
      }),
      tx({ id: 'tx-new', amount: 50, date: '2026-08-27' }),
    ]);
  });

  it('starts from the balance and subtracts only the bills still to come', async () => {
    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    // Balance 500 − 2050 + 2900 − 50 = 1300; rent 900 not yet debited → 400.
    expect(container.querySelector('.hero-figure')).toHaveTextContent('400');
    expect(screen.queryByText(/Over by/)).not.toBeInTheDocument();
  });

  it('measures the runway to the next payday', async () => {
    renderDashboard();

    // 27 Aug → 25 Sep inclusive.
    await waitFor(() => expect(screen.getByText('30 days left')).toBeInTheDocument());
  });
});

// The ordinary case: no recurring template for your own pay, you log it when it
// lands. The payment itself has to anchor the budget month, or the anchor never
// fires for anyone who does it that way.
describe('Dashboard — payday read from the salary that landed', () => {
  it('follows a salary logged as a plain movement', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    await db.recurrings.add(rec('r-rent', 'Loyer', { amount: 900, dueDay: 5 }));
    await db.transactions.bulkAdd([
      {
        id: 'tx-old', kind: 'expense', accountId: 'acc-1', amount: 2050, date: '2026-08-10',
        createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z',
      },
      {
        id: 'tx-sal', kind: 'income', accountId: 'acc-1', amount: 2979.53, date: '2026-08-26',
        incomeType: 'Salaire',
        createdAt: '2026-08-26T10:00:00.000Z', updatedAt: '2026-08-26T10:00:00.000Z',
      },
      {
        id: 'tx-new', kind: 'expense', accountId: 'acc-1', amount: 50, date: '2026-08-27',
        createdAt: '2026-08-27T10:00:00.000Z', updatedAt: '2026-08-27T10:00:00.000Z',
      },
    ]);

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    // Balance 500 − 2050 + 2979,53 − 50 = 1379,53; rent 900 to come → 479,53.
    expect(container.querySelector('.hero-figure')).toHaveTextContent('479,53');
    expect(screen.getByText('30 days left')).toBeInTheDocument();
  });
});

describe('Dashboard — quick-log tiles follow the period and the scope', () => {
  const category = (id: string, name: string, sortOrder: number) => ({
    id,
    name,
    icon: 'ShoppingCart',
    color: '#7C3AED',
    isDefault: false,
    sortOrder,
  });
  const expense = (id: string, accountId: string, categoryId: string, date: string): Transaction => ({
    id,
    kind: 'expense',
    accountId,
    categoryId,
    amount: 10,
    date,
    createdAt: `${date}T10:00:00.000Z`,
    updatedAt: `${date}T10:00:00.000Z`,
  });
  const salary = (): Transaction => ({
    id: 'tx-sal',
    kind: 'income',
    accountId: 'acc-1',
    amount: 2900,
    date: '2026-08-26',
    incomeType: 'Salaire',
    createdAt: '2026-08-26T10:00:00.000Z',
    updatedAt: '2026-08-26T10:00:00.000Z',
  });
  const tiles = () => [...document.querySelectorAll('.ql-lbl')].map((n) => n.textContent);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026, cycle opened on the 26th
    await db.accounts.add({ ...account('acc-2', 'Épargne'), order: 1 });
    await db.categories.bulkAdd([category('c-old', 'OldHabit', 0), category('c-new', 'NewHabit', 1)]);
  });

  it('orders quick-log tiles by the current pay period rather than all time', async () => {
    await db.transactions.bulkAdd([
      salary(),
      // Three entries in the previous cycle: all-time they would lead.
      expense('e-1', 'acc-1', 'c-old', '2026-08-05'),
      expense('e-2', 'acc-1', 'c-old', '2026-08-10'),
      expense('e-3', 'acc-1', 'c-old', '2026-08-15'),
      expense('e-4', 'acc-1', 'c-new', '2026-08-27'),
    ]);

    renderDashboard();

    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    expect(tiles()).toEqual(['NewHabit']);
  });

  it('orders quick-log tiles by the selected account scope', async () => {
    await db.transactions.bulkAdd([
      salary(),
      // Three entries in this cycle, but on another account.
      expense('e-1', 'acc-2', 'c-old', '2026-08-27'),
      expense('e-2', 'acc-2', 'c-old', '2026-08-27'),
      expense('e-3', 'acc-2', 'c-old', '2026-08-27'),
      expense('e-4', 'acc-1', 'c-new', '2026-08-27'),
    ]);

    renderScoped('/?account=acc-1');

    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    expect(tiles()).toEqual(['NewHabit']);
  });
});

// A debited bill must not move the figure: the balance drops and the upcoming
// bills drop by the same amount. Only real spending moves it.
describe('Dashboard — a settled bill leaves the figure alone', () => {
  it('does not subtract a bill that is already out of the balance', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0));

    await db.recurrings.add(
      rec('r-rent', 'Loyer', {
        amount: 900,
        dueDay: 27,
        history: [
          { month: '2026-08', amount: 900, transactionId: 'tx-rent', occurrence: '2026-08-27' },
        ],
      }),
    );
    await db.transactions.bulkAdd([
      {
        id: 'tx-sal', kind: 'income', accountId: 'acc-1', amount: 2979.53, date: '2026-08-26',
        incomeType: 'Salaire',
        createdAt: '2026-08-26T10:00:00.000Z', updatedAt: '2026-08-26T10:00:00.000Z',
      },
      {
        id: 'tx-rent', kind: 'expense', accountId: 'acc-1', amount: 900, date: '2026-08-27',
        recurringSourceId: 'r-rent',
        createdAt: '2026-08-27T10:00:00.000Z', updatedAt: '2026-08-27T10:00:00.000Z',
      },
    ]);

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    // Balance 500 + 2979,53 − 900 = 2579,53; nothing left to come.
    expect(container.querySelector('.hero-figure')).toHaveTextContent('2 579,53');
  });
});

describe('Dashboard — an account excluded from Left to spend', () => {
  it('leaves the excluded balance and its bills out of the hero in all-accounts view', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    // acc-1 has no flag (created before it existed) and must count as included.
    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 1000,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.bulkAdd([
      rec('r-in', 'Loyer inclus', { amount: 100, dueDay: 5 }),
      rec('r-out', 'Charge exclue', { accountId: 'acc-2', amount: 900, dueDay: 5 }),
    ]);

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    // Only acc-1 counts: 500 − 100. Counting everything would give 1500 − 1000 = 500,
    // counting the excluded bill but not its balance would give −500.
    expect(container.querySelector('.hero-figure')).toHaveTextContent('400');
  });

  it('does not list a bill from the excluded account in all-accounts view', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 28, 10, 0, 0));

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.bulkAdd([
      rec('r-1', 'Loyer'),
      rec('r-2', 'Assurance épargne', { accountId: 'acc-2' }),
    ]);

    renderDashboard();

    await waitFor(() => expect(screen.getByText('Loyer')).toBeInTheDocument());
    expect(screen.queryByText('Assurance épargne')).not.toBeInTheDocument();
  });

  it('still counts the excluded account when it is selected alone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0));

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 1000,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.add(
      rec('r-out', 'Charge exclue', { accountId: 'acc-2', amount: 900, dueDay: 5 }),
    );
    await db.categories.add({
      id: 'c-single', name: 'SingleHabit', icon: 'ShoppingCart', color: '#000',
      isDefault: false, sortOrder: 0,
    });
    await db.transactions.bulkAdd([
      {
        id: 'tx-in', kind: 'income', accountId: 'acc-2', amount: 200, date: '2026-08-10',
        createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z',
      },
      {
        id: 'tx-out', kind: 'expense', accountId: 'acc-2', amount: 50, date: '2026-08-11',
        createdAt: '2026-08-11T10:00:00.000Z', updatedAt: '2026-08-11T10:00:00.000Z',
      },
      {
        id: 'tx-cat', kind: 'expense', accountId: 'acc-2', amount: 30, categoryId: 'c-single',
        date: '2026-08-12',
        createdAt: '2026-08-12T10:00:00.000Z', updatedAt: '2026-08-12T10:00:00.000Z',
      },
    ]);

    const { container } = renderScoped('/?account=acc-2');

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    // Explicit single-account scope wins: 1000 + 200 − 50 − 30 − 900. The
    // hero-foot totals, owed list, runway share (80 of 220 + 80 = 27%) and
    // tiles read the same scope, exclusion aside — each on its own live
    // query, so poll until they all settle.
    const foot = container.querySelector('.hero-foot');
    await waitFor(() => {
      expect(container.querySelector('.hero-figure')).toHaveTextContent('220');
      expect(foot?.textContent).toMatch(/Income200/);
      expect(foot?.textContent).toMatch(/Expenses80/);
      expect(screen.getByText('Charge exclue')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: /27% of budget spent/ })).toBeInTheDocument();
      expect([...document.querySelectorAll('.ql-lbl')].map((n) => n.textContent)).toContain('SingleHabit');
    });
  });

  it('leaves the excluded account spending out of the runway', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    await db.accounts.update('acc-1', { openingBalance: 1000 });
    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 0,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.add(rec('r-in', 'Loyer inclus', { amount: 100, dueDay: 5 }));
    await db.transactions.bulkAdd([
      {
        id: 'tx-in', kind: 'expense', accountId: 'acc-1', amount: 100, date: '2026-08-11',
        createdAt: '2026-08-11T10:00:00.000Z', updatedAt: '2026-08-11T10:00:00.000Z',
      },
      {
        id: 'tx-out', kind: 'expense', accountId: 'acc-2', amount: 400, date: '2026-08-10',
        createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z',
      },
    ]);

    renderDashboard();

    // With the exclusion: left 800, spent 100 of 900 = 11%. Removing only the
    // variable-spending filter leaves left at 800 (the runway cancels spent in
    // the remaining figure) but spent becomes 500 of 1300 = 38%, so the share
    // is the only witness. Removing the whole exclusion would give left 400
    // and 500 of 900 = 56%.
    await waitFor(() =>
      expect(screen.getByRole('img', { name: /11% of budget spent/ })).toBeInTheDocument(),
    );
  });

  it('leaves the excluded account out of the hero-foot totals', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 0,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.add(rec('r-in', 'Loyer inclus', { amount: 100, dueDay: 5 }));
    const tx = (id: string, accountId: string, kind: 'income' | 'expense', amount: number) => ({
      id, kind, accountId, amount, date: '2026-08-10',
      createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z',
    });
    await db.transactions.bulkAdd([
      tx('tx-in-in', 'acc-1', 'income', 200),
      tx('tx-in-out', 'acc-1', 'expense', 100),
      tx('tx-out-in', 'acc-2', 'income', 700),
      tx('tx-out-out', 'acc-2', 'expense', 400),
    ]);

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    const foot = container.querySelector('.hero-foot');
    expect(foot).toHaveTextContent('200');
    expect(foot).toHaveTextContent('100');
    expect(foot?.textContent).not.toContain('700');
    expect(foot?.textContent).not.toContain('900');
  });

  it('does not count excluded-account spending toward the quick-log tiles', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 0,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.categories.bulkAdd([
      { id: 'c-out', name: 'ExcludedHabit', icon: 'ShoppingCart', color: '#000', isDefault: false, sortOrder: 0 },
      { id: 'c-in', name: 'IncludedHabit', icon: 'ShoppingCart', color: '#000', isDefault: false, sortOrder: 1 },
    ]);
    const expense = (id: string, accountId: string, categoryId: string): Transaction => ({
      id, kind: 'expense', accountId, categoryId, amount: 10, date: '2026-08-10',
      createdAt: '2026-08-10T10:00:00.000Z', updatedAt: '2026-08-10T10:00:00.000Z',
    });
    await db.transactions.bulkAdd([
      expense('e-1', 'acc-2', 'c-out'),
      expense('e-2', 'acc-2', 'c-out'),
      expense('e-3', 'acc-2', 'c-out'),
      expense('e-4', 'acc-1', 'c-in'),
    ]);

    renderDashboard();

    const tiles = () => [...document.querySelectorAll('.ql-lbl')].map((n) => n.textContent);
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    expect(tiles()).toEqual(['IncludedHabit']);
  });

  it('counts only included accounts in the no-budget balance fallback', async () => {
    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 1000,
      order: 1,
      includeInLeftToSpend: false,
    });

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Balance · 1')).toBeInTheDocument());
    expect(container.querySelector('.hero-figure')).toHaveTextContent('500');
  });

  it('fills the owed list from included bills behind four excluded ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 28, 10, 0, 0));

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.bulkAdd([
      rec('r-x1', 'Excluded 1', { accountId: 'acc-2' }),
      rec('r-x2', 'Excluded 2', { accountId: 'acc-2' }),
      rec('r-x3', 'Excluded 3', { accountId: 'acc-2' }),
      rec('r-x4', 'Excluded 4', { accountId: 'acc-2' }),
      rec('r-in', 'IncludedLate'),
    ]);

    renderDashboard();

    // Filtering happens before the slice of four, so the fifth bill still shows.
    await waitFor(() => expect(screen.getByText('IncludedLate')).toBeInTheDocument());
    expect(screen.queryByText('Excluded 1')).not.toBeInTheDocument();
  });

  it('zeroes the hero when every account is excluded', async () => {
    await db.accounts.update('acc-1', { includeInLeftToSpend: false });
    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 1000,
      order: 1,
      includeInLeftToSpend: false,
    });
    // Movement rows prove the data actually loaded (the plain "Balance" label
    // and zero figure also show on the first, still-empty render), and dating
    // them in the real current month makes the zeroed hero-foot below prove
    // the empty included set filtered them out, not the calendar.
    const day = `${currentMonth()}-10`;
    await db.transactions.bulkAdd([
      {
        id: 'tx-marker-in', kind: 'income', accountId: 'acc-1', amount: 77,
        merchant: 'AllExcludedMarker', date: day,
        createdAt: `${day}T10:00:00.000Z`, updatedAt: `${day}T10:00:00.000Z`,
      },
      {
        id: 'tx-marker-out', kind: 'expense', accountId: 'acc-1', amount: 33,
        merchant: 'AllExcludedExpense', date: day,
        createdAt: `${day}T10:00:00.000Z`, updatedAt: `${day}T10:00:00.000Z`,
      },
    ]);

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('AllExcludedMarker')).toBeInTheDocument());
    expect(screen.getByText('Balance')).toBeInTheDocument();
    expect(container.querySelector('.hero-figure')).toHaveTextContent('0');
    const foot = container.querySelector('.hero-foot');
    expect(foot?.textContent).toMatch(/Income0/);
    expect(foot?.textContent).toMatch(/Expenses0/);
    expect(foot?.textContent).not.toContain('77');
    expect(foot?.textContent).not.toContain('33');
  });

  it('falls back to the included balance when only excluded bills exist', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 1000,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.add(
      rec('r-out', 'Charge exclue', { accountId: 'acc-2', amount: 900, dueDay: 5 }),
    );

    const { container } = renderDashboard();

    // No included bill means no budget: plain balance fallback over the one
    // included account, not the "Left to spend" hero.
    await waitFor(() => expect(screen.getByText('Balance · 1')).toBeInTheDocument());
    expect(screen.queryByText('Left to spend')).not.toBeInTheDocument();
    expect(container.querySelector('.hero-figure')).toHaveTextContent('500');
  });

  it('keys transfer bills on the paying account, not the receiver', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 27, 10, 0, 0)); // 27 Aug 2026

    await db.accounts.add({
      ...account('acc-2', 'Épargne'),
      openingBalance: 0,
      order: 1,
      includeInLeftToSpend: false,
    });
    await db.recurrings.bulkAdd([
      // Money leaving the included account to the excluded one still counts.
      rec('r-out', 'Transfert sortant', { amount: 300, dueDay: 5, receiverAccountId: 'acc-2' }),
      // Money arriving from the excluded account counts only once it lands.
      rec('r-in', 'Transfert entrant', {
        accountId: 'acc-2', amount: 900, dueDay: 5, receiverAccountId: 'acc-1',
      }),
    ]);

    const { container } = renderDashboard();

    await waitFor(() => expect(screen.getByText('Left to spend')).toBeInTheDocument());
    // 500 − 300 outgoing; the 900 incoming is not subtracted.
    expect(container.querySelector('.hero-figure')).toHaveTextContent('200');
    expect(screen.getByText('Transfert sortant')).toBeInTheDocument();
    expect(screen.queryByText('Transfert entrant')).not.toBeInTheDocument();
  });
});
