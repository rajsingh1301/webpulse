/** Shapes of the demo API, shared by the server and the rider app. */
export type OrderStatus = 'assigned' | 'picked' | 'delivered';

export interface OrderSummary {
  id: string;
  customer: string;
  area: string;
  amount: number;
  payment: 'cod' | 'prepaid';
  status: OrderStatus;
  eta: string;
}

export interface OrderDetail extends OrderSummary {
  phone: string;
  address: string;
  landmark: string;
  instructions: string;
  items: Array<{ name: string; qty: number; price: number }>;
  history: Array<{ at: string; text: string }>;
  route: Array<{ step: number; text: string; meters: number }>;
}

export interface EarningsSummary {
  delivered: number;
  collected: number;
  cash: number;
  upi: number;
  paidOrders: number;
  earnings: number;
}

export interface Truth {
  actions: string[];
  duplicatePayments: number;
  payments: number;
  delivered: number;
  proofs: number;
  proofBytes: number;
  events: number;
  idempotentReplays: number;
  bytesIn: number;
  bytesOut: number;
  requests: number;
}
