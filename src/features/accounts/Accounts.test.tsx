// happy-dom ships no IndexedDB, so Dexie needs a shim. This import must come
// before anything that pulls in '@/db/db'.
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import i18n from '@/i18n';
import { SettingsProvider } from '@/store/SettingsContext';
import { AccountScopeProvider } from '@/store/AccountScopeContext';
import { Accounts } from '@/features/accounts/Accounts';
import { db } from '@/db/db';
import type { Account } from '@/types/models';

const account = (over: Partial<Account> = {}): Account => ({
  id: 'acc-1',
  name: 'Courant',
  type: 'courant',
  color: '#2B2823',
  icon: 'Wallet',
  openingBalance: 500,
  order: 0,
  archived: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const renderAccounts = () =>
  render(
    <MemoryRouter>
      <SettingsProvider>
        <AccountScopeProvider>
          <Accounts />
        </AccountScopeProvider>
      </SettingsProvider>
    </MemoryRouter>,
  );

beforeEach(async () => {
  await i18n.changeLanguage('en');
  await Promise.all(db.tables.map((t) => t.clear()));
  // No flag: an account created before the flag existed.
  await db.accounts.add(account());
});

describe('Accounts — Include in Left to spend', () => {
  it('defaults a legacy account to included and saves the exclusion', async () => {
    const user = userEvent.setup();
    renderAccounts();

    await user.click(await screen.findByText('Courant'));
    expect(screen.queryByText(/Excluded from Left to spend/)).not.toBeInTheDocument();

    const toggle = await screen.findByRole('button', { name: 'Include in Left to spend' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      expect((await db.accounts.get('acc-1'))?.includeInLeftToSpend).toBe(false);
    });
  });

  it('defaults the toggle on for a new account and persists exclusion at creation', async () => {
    const user = userEvent.setup();
    renderAccounts();

    await user.click(await screen.findByRole('button', { name: '+ Add' }));

    const toggle = await screen.findByRole('button', { name: 'Include in Left to spend' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      const created = (await db.accounts.toArray()).find((a) => a.id !== 'acc-1');
      expect(created?.includeInLeftToSpend).toBe(false);
    });
  });

  it('saves a new account left untouched as included', async () => {
    const user = userEvent.setup();
    renderAccounts();

    await user.click(await screen.findByRole('button', { name: '+ Add' }));
    const toggle = await screen.findByRole('button', { name: 'Include in Left to spend' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      const created = (await db.accounts.toArray()).find((a) => a.id !== 'acc-1');
      expect(created?.includeInLeftToSpend).toBe(true);
    });
  });

  it('re-includes an excluded account from the edit form', async () => {
    await db.accounts.update('acc-1', { includeInLeftToSpend: false });
    const user = userEvent.setup();
    renderAccounts();

    await user.click(await screen.findByText('Courant'));
    const toggle = await screen.findByRole('button', { name: 'Include in Left to spend' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(async () => {
      expect((await db.accounts.get('acc-1'))?.includeInLeftToSpend).toBe(true);
    });
  });

  it('reopens an excluded account with the toggle off', async () => {
    await db.accounts.update('acc-1', { includeInLeftToSpend: false });
    const user = userEvent.setup();
    renderAccounts();

    expect(await screen.findByText(/Excluded from Left to spend/)).toBeInTheDocument();
    await user.click(await screen.findByText('Courant'));

    const toggle = await screen.findByRole('button', { name: 'Include in Left to spend' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});
