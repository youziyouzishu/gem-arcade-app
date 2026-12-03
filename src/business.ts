export type LedgerRow = {
  id: number;
  unit: 'cardHundredths' | 'demoGems';
  delta: number;
  kind: string;
  createdAt: number;
};

export type MineTier = {
  id: string;
  name: string;
  stake: number;
  totalRelease: number;
  days: number;
};

type MineRun = {
  runId: string;
  tier: string;
  elapsedDays: number;
  released: number;
  totalRelease: number;
  status: 'running' | 'complete';
  nextReleaseAt: number | null;
};

export type BusinessState = {
  playerId: string;
  balance: number;
  identity: { verified: boolean; phone: string | null };
  referral: { parentId: string | null; directQualified: number; fruitAvailable: number; fruitClaimed: number };
  card: {
    amountCents: number;
    balanceHundredths: number;
    order: { orderId: string; status: 'paid' | 'refunded' } | null;
    pet: { name: string; elapsedDays: number; totalDays: number; status: 'active' | 'complete' | 'refunded' } | null;
    ledger: LedgerRow[];
  };
  mines: { tiers: MineTier[]; runs: MineRun[] };
  guild: {
    membership: 'president' | 'vice' | null;
    status: 'none' | 'pending' | 'approved' | 'rejected';
    application?: { role: 'president' | 'vice'; presidentId: string | null; pledge: number } | null;
    viceCount: number;
  };
  dealer: {
    level: 1 | 2 | null;
    stock: number;
    unitPriceCents: number | null;
    orders?: Array<{
      orderId: string;
      quantity: number;
      amountCents: number;
      status: 'pending' | 'approved' | 'rejected';
      createdAt: number;
    }>;
  };
  ledger: LedgerRow[];
  giftQuote?: {
    recipientId: string;
    recipientRole?: 'president' | 'vice' | 'member';
    amountHundredths: number;
    debitHundredths: number;
    recipientHundredths: number;
    feeHundredths: number;
  };
};

export type BusinessCommand =
  | { action: 'verify'; name: string; phone: string; id: string; code: string }
  | { action: 'bindReferrer'; referrerId: string }
  | { action: 'orderCard'; requestId: string; dealerId?: string }
  | { action: 'claimFruit' | 'applyGuild'; requestId: string }
  | { action: 'startMine'; requestId: string; tier: string }
  | { action: 'applyVice'; requestId: string; presidentId: string }
  | { action: 'orderDealerStock'; requestId: string; quantity: number }
  | { action: 'giftQuote'; recipientId: string; amountHundredths: number };

export function gemAmount(hundredths: number) {
  return (hundredths / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}
