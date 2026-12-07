export type Role = 'invoice' | 'products' | 'office' | 'warehouse' | 'labels' | 'owner';

export type PriceTier = 'wholesale' | 'bulk';

export type OrderStatus = 'new' | 'ready' | 'issued' | 'cancelled';

export type PaymentStatus = 'unpaid' | 'paid' | 'debt' | 'partial';

export interface Settings {
  company_name: string;
  bin: string;
  city: string;
  address: string;
  phone: string;
  invoice_note: string;
  next_order_num?: string;
}

export interface Product {
  id: number;
  name: string;
  sku: string | null;
  barcode: string | null;
  box_barcode: string | null;
  pack_size: number;
  unit: string;
  category: string;
  shelf: string;
  wholesale_price: number;
  bulk_price: number;
  stock: number;
  emoji: string;
  created_at?: string;
}

export interface Client {
  id: number;
  name: string;
  phone: string;
  city: string;
  price_tier: PriceTier;
  debt: number;
  notes: string;
  order_count?: number;
  custom_prices_count?: number;
  created_at?: string;
}

export interface ClientPrice {
  client_id: number;
  product_id: number;
  custom_price: number;
}

export interface Order {
  id: number;
  order_number: string;
  qr_token: string;
  offline_id: string | null;
  client_id: number | null;
  client_name: string;
  price_tier: PriceTier;
  seller_name: string;
  status: OrderStatus;
  payment_status: PaymentStatus;
  payment_method: string;
  total_amount: number;
  paid_amount: number;
  debt_amount: number;
  comment: string;
  created_at: string;
  processed_at: string | null;
  issued_at: string | null;
  issued_by: string;
  items_count?: number;
  total_qty?: number;
}

export interface OrderItem {
  id: number;
  order_id: number;
  product_id: number | null;
  product_name: string;
  sku: string;
  barcode: string;
  shelf: string;
  unit: string;
  pack_size: number;
  qty: number;
  picked_qty: number;
  unit_price: number;
  line_total: number;
}

export interface DebtTransaction {
  id: number;
  client_id: number;
  order_id: number | null;
  order_number?: string | null;
  type: 'order_debt' | 'repayment' | 'adjustment';
  amount: number;
  payment_method: string;
  note: string;
  created_at: string;
}

export interface NetworkUrl {
  interface: string;
  ip: string;
  url: string;
}

export interface BootstrapPayload {
  settings: Settings;
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  networkUrls: NetworkUrl[];
  serverTime: string;
}

export interface OfflineOrderPayload {
  offline_id: string;
  client_id: number | null;
  client_name: string;
  price_tier: PriceTier;
  seller_name: string;
  comment: string;
  created_at: string;
  payment?: {
    payment_status: 'paid' | 'debt' | 'partial';
    payment_method: string;
    paid_amount?: number;
  };
  items: {
    product_id: number;
    product_name: string;
    sku: string;
    barcode: string;
    shelf: string;
    unit: string;
    pack_size: number;
    qty: number;
    unit_price: number;
  }[];
}

export interface ReportSummary {
  period: string;
  ordersCount: number;
  totalRevenue: number;
  totalPaid: number;
  totalOrderDebt: number;
  totalReceivables: number;
  statusCounts: {
    new: number;
    ready: number;
    issued: number;
  };
  paymentBreakdown: {
    cash: number;
    kaspi: number;
    card: number;
    debt: number;
    mixed: number;
    unpaid: number;
  };
  topProducts: {
    product_id: number | null;
    product_name: string;
    total_qty: number;
    total_sales: number;
  }[];
  lowStockProducts: Product[];
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  detail?: string;
}
