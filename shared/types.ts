import type { Category, TaskStatus } from './rules.ts';

/** Shapes the API returns, shared by server (which builds them) and app (which shows them). */

export interface Rating {
  avg: number | null;
  count: number;
}

/** What anyone can see of a person (spec, Profilo pubblico): never address or phone. */
export interface PublicUser {
  id: string;
  /** First name and surname initial: "Giulia R." */
  name: string;
  city: string | null;
  joinedAt: number;
  verified: boolean;
  asRunner: Rating & { completed: number };
  asUser: Rating & { completed: number };
}

/** The signed-in account. */
export interface Me {
  id: string;
  email: string | null;
  name: string | null;
  city: string | null;
  /** "+39 333 ••• 4567" once verified. */
  phone: string | null;
  phoneVerified: boolean;
  runnerActive: boolean;
  paypalEmail: string | null;
  createdAt: number;
  /** Development only: a demo account, signed in without Google or Apple. */
  demo: boolean;
}

export type OfferStatus = 'active' | 'accepted' | 'withdrawn' | 'closed';

export interface OfferView {
  id: number;
  runner: PublicUser;
  feeCents: number;
  /** When the runner expects to deliver. */
  etaAt: number;
  message: string | null;
  status: OfferStatus;
  createdAt: number;
}

export type PaymentStatus = 'pending_approval' | 'authorized' | 'captured' | 'voided';

export interface PaymentView {
  id: number;
  /** main: fee + products budget; extra: a budget increase approved in chat. */
  kind: 'main' | 'extra';
  provider: 'simulated' | 'paypal';
  status: PaymentStatus;
  /** Authorized amount. */
  amountCents: number;
  capturedCents: number;
  /** PayPal page where the user approves; null for the simulated provider. */
  approveUrl: string | null;
}

export interface MoneyView {
  feeCents: number;
  /** Products budget authorized so far (main + approved extras). */
  budgetCents: number;
  platformFeeCents: number;
  /** What the runner receives for the service: fee minus platform commission. */
  runnerNetFeeCents: number;
  /** Receipt amount, once uploaded. */
  receiptCents: number | null;
  /** What will be (or was) charged: min(receipt, budget) + fee. */
  totalCents: number;
}

export type ProofKind = 'receipt' | 'delivery' | 'wait';

export interface ProofView {
  id: number;
  kind: ProofKind;
  imageUrl: string | null;
  amountCents: number | null;
  note: string | null;
  createdAt: number;
}

export type MessageKind = 'text' | 'budget_request' | 'substitution' | 'system';

export interface MessageView {
  id: number;
  fromId: string;
  toId: string;
  kind: MessageKind;
  text: string | null;
  imageUrl: string | null;
  /** budget_request: the products budget asked in addition. */
  amountCents: number | null;
  answer: 'approved' | 'rejected' | null;
  createdAt: number;
}

export interface ReviewView {
  id: number;
  taskId: string;
  author: { id: string; name: string };
  /** The role of the person reviewed on that task. */
  role: 'runner' | 'user';
  stars: number;
  text: string | null;
  reply: string | null;
  createdAt: number;
}

/** How the signed-in person relates to a task. */
export type TaskRole = 'owner' | 'runner' | 'candidate' | 'viewer';

export interface ContactView {
  myPhoneShared: boolean;
  otherName: string;
  /** Only if the other party chose to share it. */
  otherPhone: string | null;
}

export interface NotificationView {
  id: number;
  title: string;
  body: string;
  url: string;
  createdAt: number;
}

/** A town (comune) picked in the task form. `bbox`: [minLon, minLat, maxLon, maxLat]. */
export interface CityPlace {
  name: string;
  province: string | null;
  lat: number;
  lon: number;
  bbox: [number, number, number, number];
}

/** An address or a business found by the autocomplete. */
export interface Place {
  /** The business's name; null for a plain address. */
  name: string | null;
  street: string | null;
  number: string | null;
  /** Ready to show and to store: "Via Dante 3, 20123 Milano". */
  address: string;
  lat: number;
  lon: number;
  /** For businesses, the kind in OpenStreetMap terms: pharmacy, supermarket… */
  kind?: string | null;
}

export interface TaskSummary {
  id: string;
  title: string;
  category: Category;
  city: string;
  status: TaskStatus;
  maxFeeCents: number;
  deadline: number;
  instantAccept: boolean;
  offerCount: number;
  owner: PublicUser;
  role: TaskRole;
  createdAt: number;
  /** The fee agreed, once an offer is accepted. */
  feeCents: number | null;
}

export interface TaskView extends TaskSummary {
  description: string;
  items: string | null;
  pickupAddress: string | null;
  /** Only the owner and the chosen runner see it (spec). */
  deliveryAddress: string | null;
  runner: PublicUser | null;
  acceptedOfferId: number | null;
  /** Owner only: every offer. */
  offers: OfferView[];
  /** Runner side: my offer on this task. */
  myOffer: OfferView | null;
  payments: PaymentView[];
  money: MoneyView | null;
  proofs: ProofView[];
  startedAt: number | null;
  /** When the runner marked the goods as collected. */
  pickedUpAt: number | null;
  /** Phone numbers between user and chosen runner; null for others or outside the active states. */
  contact: ContactView | null;
  deliveredAt: number | null;
  completedAt: number | null;
  /** When the payment is captured automatically if the user does nothing. */
  autoCaptureAt: number | null;
  dispute: { openedBy: string; reason: string; createdAt: number } | null;
  /** My review of the other party, and whether I can still write one. */
  myReview: ReviewView | null;
  canReview: boolean;
  canDispute: boolean;
  /** People I can chat with about this task. */
  chatWith: { id: string; name: string; unread: number }[];
}

export interface ChatThread {
  taskId: string;
  taskTitle: string;
  other: { id: string; name: string };
  last: MessageView;
  unread: number;
}
