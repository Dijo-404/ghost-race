import { Router } from 'express';
import { listLedger } from '@ghost/store/ledger';
import type { LedgerRow } from '@ghost/store';
import { ctxOf } from '../ctx.js';
import type { Network } from '../ref.js';

const TX = /^(0\.0\.\d+)@(\d+)\.(\d{9})$/;

interface LedgerEntry {
  sequence: number;
  consensusTimestamp: string;
  kind: string;
  source: string;
  unit: string;
  amountTinybar: string;
  counterparty: string | null;
  payee: string | null;
  tx: string | null;
  ref: string | null;
  isTeam: boolean;
  url: string | null;
}

function hashscanTx(tx: string | null, network: Network): string | null {
  const m = tx === null ? null : TX.exec(tx);
  return m ? `https://hashscan.io/${network}/transaction/${m[1]}-${m[2]}-${m[3]}` : null;
}

function totalsOf(entries: LedgerEntry[]) {
  let revenue = 0n;
  let cost = 0n;
  let gas = 0n;
  const payers = new Set<string>();
  for (const e of entries) {
    const amount = BigInt(e.amountTinybar);
    if (e.unit === 'wei') gas += amount;
    else if (e.kind === 'cost') cost += amount;
    else if (e.kind === 'revenue' && !e.isTeam) {
      revenue += amount;
      if (e.counterparty !== null) payers.add(e.counterparty);
    }
  }
  return {
    revenueTinybar: revenue.toString(),
    costTinybar: cost.toString(),
    netTinybar: (revenue - cost).toString(),
    gasCostWei: gas.toString(),
    distinctOutsidePayers: payers.size,
  };
}

const router = Router();

router.get('/ledger', async (req, res) => {
  const ctx = ctxOf(req);
  const teams = ctx.config.TEAM_ACCOUNTS;
  const rows = (await listLedger(ctx.pool())).sort((a, b) => {
    const d = BigInt(a.seq) - BigInt(b.seq);
    return d < 0n ? -1 : d > 0n ? 1 : 0;
  });
  const entries: LedgerEntry[] = rows.map((r: LedgerRow) => ({
    sequence: Number(r.seq),
    consensusTimestamp: r.consensus_ts,
    kind: r.kind,
    source: r.source,
    unit: r.unit,
    amountTinybar: r.amount_tinybar,
    counterparty: r.counterparty,
    payee: r.payee,
    tx: r.tx,
    ref: r.ref,
    isTeam: r.is_team || (r.counterparty !== null && teams.includes(r.counterparty)),
    url: hashscanTx(r.tx, ctx.config.HEDERA_NETWORK),
  }));
  res.json({ entries, totals: totalsOf(entries), teamAccounts: teams });
});

export default router;
