import { Image, Text, View } from 'react-native';
import type { MoneyView, ProofView, TaskRole } from '@shared/types';
import { mediaUrl } from '@/api/client';
import { C, Card, H2, Row, Small } from '@/ui/kit';
import { euro, when } from '@/ui/format';

/** What is authorized and what will be charged; the runner also sees the platform commission. */
export function MoneyCard({ m, role, final }: { m: MoneyView; role: TaskRole; final: boolean }) {
  const products = m.receiptCents === null ? null : Math.min(m.receiptCents, m.budgetCents);
  return (
    <Card>
      <H2>Pagamento</H2>
      <Row label="Compenso del runner" value={euro(m.feeCents)} />
      <Row label="Budget prodotti autorizzato" value={euro(m.budgetCents)} />
      {products !== null ? <Row label="Scontrino" value={euro(m.receiptCents!)} /> : null}
      {m.receiptCents !== null && m.receiptCents > m.budgetCents ? <Small style={{ color: C.red }}>Lo scontrino supera il budget autorizzato: si incassa solo il budget.</Small> : null}
      <Row strong label={final ? 'Totale pagato' : products === null ? 'Massimo autorizzato' : 'Totale da pagare'} value={euro(m.totalCents)} />
      {role === 'runner' ? (
        <>
          <View style={{ height: 1, backgroundColor: C.line }} />
          <Row label="Commissione Runner" value={`- ${euro(m.platformFeeCents)}`} />
          <Row strong label="Ricevi per il servizio" value={euro(m.runnerNetFeeCents)} />
          {products !== null ? <Small>Più il rimborso dei prodotti: {euro(products)}. Le commissioni PayPal sono a parte.</Small> : null}
        </>
      ) : (
        <Small>Viene incassato solo lo scontrino reale più il compenso; il resto dell’autorizzazione torna disponibile.</Small>
      )}
    </Card>
  );
}

const PROOF_LABEL = { receipt: 'Scontrino', delivery: 'Consegna', wait: 'Attesa registrata' } as const;

export function ProofList({ proofs }: { proofs: ProofView[] }) {
  if (!proofs.length) return null;
  return (
    <Card>
      <H2>Prove</H2>
      {proofs.map((p) => (
        <View key={p.id} style={{ gap: 6 }}>
          <Text style={{ fontWeight: '700', color: C.ink }}>
            {PROOF_LABEL[p.kind]}{p.amountCents !== null ? ` · ${euro(p.amountCents)}` : ''}  <Text style={{ fontWeight: '400', color: C.mute }}>{when(p.createdAt)}</Text>
          </Text>
          {p.imageUrl ? <Image source={{ uri: mediaUrl(p.imageUrl)! }} style={{ width: '100%', height: 220, borderRadius: 12, backgroundColor: C.field }} resizeMode="cover" accessibilityLabel={`Foto: ${PROOF_LABEL[p.kind]}`} /> : null}
          {p.note ? <Small>{p.note}</Small> : null}
        </View>
      ))}
    </Card>
  );
}
