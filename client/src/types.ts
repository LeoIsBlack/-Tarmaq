/** Куда открыть раздел с главного экрана или из поиска: нужная вкладка, запись или отсканированный код */
export interface SectionStart {
  salesFilter?: 'sales-paid' | 'sales-debt';
  view?: 'debtors' | 'suppliers' | 'new-receipt' | 'low' | 'zero' | 'new-product' | 'excel' | 'staff';
  /** За какое время открыть отчёт */
  period?: ReportPeriod;
  code?: string;
  productId?: number;
  orderId?: number;
  clientId?: number;
}

export type ReportPeriod = 'day' | 'week' | 'month';

export type Role = 'home' | 'invoice' | 'products' | 'office' | 'warehouse' | 'receiving' | 'labels' | 'stocktake' | 'owner' | 'cabinet' | 'chats';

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
  store_logo?: string;
  receipt_template?: string;
  label_template?: string;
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
  /** Последняя закупочная цена (из приёмки или вручную) */
  purchase_price: number;
  /** Свой порог «заканчивается» */
  min_stock: number;
  brand: string;
  /** «Оригинал», «Копия»… — различает товары с одним штрихкодом */
  variant: string;
  /** /photos/… или пусто */
  photo: string;
  track_expiry: number;
  note: string;
  /** Доп. штрихкоды: qty — сколько штук означает один скан */
  extra_barcodes: { code: string; qty: number }[];
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  bin: string;
  city: string;
  notes: string;
  /** Наш долг поставщику */
  debt: number;
  receipts_count?: number;
  last_receipt_at?: string | null;
  created_at?: string;
}

export interface SupplierTransaction {
  id: number;
  supplier_id: number;
  receipt_id: number | null;
  receipt_number?: string | null;
  type: 'receipt' | 'payment' | 'adjustment';
  amount: number;
  payment_method: string;
  note: string;
  created_at: string;
}

export type ReceiptStatus = 'open' | 'review' | 'posted' | 'cancelled';

export interface Receipt {
  id: number;
  receipt_number: string;
  supplier_id: number | null;
  supplier_name: string;
  supplier_doc: string;
  status: ReceiptStatus;
  comment: string;
  created_by: string;
  created_at: string;
  submitted_at: string | null;
  submitted_by: string;
  posted_at: string | null;
  posted_by: string;
  total_cost: number;
  paid_amount: number;
  payment_method: string;
  items_count?: number;
  total_qty?: number;
  new_count?: number;
}

export interface ReceiptItem {
  id: number;
  receipt_id: number;
  /** null — новый товар, появится в каталоге при проведении */
  product_id: number | null;
  product_name: string;
  barcode: string;
  box_barcode: string;
  pack_size: number;
  unit: string;
  shelf: string;
  category: string;
  brand: string;
  variant: string;
  qty: number;
  cost_price: number;
  new_wholesale_price: number | null;
  new_bulk_price: number | null;
  expiry_date: string;
  batch: string;
  current_stock: number | null;
  current_wholesale: number | null;
  current_bulk: number | null;
  current_purchase: number | null;
  track_expiry: number | null;
  photo: string | null;
}

export interface ReceiptDetails {
  receipt: Receipt;
  items: ReceiptItem[];
  supplier: Supplier | null;
}

export interface StockMove {
  id: number;
  product_id: number;
  type: 'receipt' | 'issue' | 'adjust' | 'writeoff' | 'initial';
  qty: number;
  stock_after: number;
  ref_type: string;
  ref_id: number | null;
  ref_number: string;
  note: string;
  user_name: string;
  created_at: string;
}

export interface ProductBatch {
  id: number;
  product_id: number;
  receipt_id: number | null;
  receipt_number: string;
  batch: string;
  expiry_date: string;
  qty: number;
  cost_price: number;
  created_at: string;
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

/** open — считают, review — сверяют расхождения, posted — проведена, остатки исправлены */
export type StocktakeStatus = 'open' | 'review' | 'posted' | 'cancelled';

export interface Stocktake {
  id: number;
  number: string;
  /** Что считаем: весь склад, одну категорию или один стеллаж (scope_value) */
  scope: 'all' | 'category' | 'rack';
  scope_value: string;
  status: StocktakeStatus;
  /** Растёт с каждым изменением: по нему видно, что считают и на другом устройстве */
  rev: number;
  created_by: string;
  created_at: string;
  submitted_by: string;
  submitted_at: string | null;
  closed_by: string;
  closed_at: string | null;
  /** Сколько товаров не посчитано; у закрытой — сколько осталось к закрытию */
  uncounted: number;
  /** Суммы приходят только тем, кто видит закуп */
  totals: {
    counted: number;
    short_count: number;
    short_qty: number;
    short_sum?: number;
    over_count: number;
    over_qty: number;
    over_sum?: number;
  };
}

export interface StocktakeItem {
  id: number;
  /** null — товар потом удалили из каталога */
  product_id: number | null;
  product_name: string;
  unit: string;
  shelf: string;
  counted: number;
  /** Остаток в программе, когда товар начали считать: разница — counted − book */
  book: number;
  /** Остаток при последнем скане: не равен book — товар продавали или принимали, пока считали */
  stock_seen: number;
  unit_cost?: number;
  /** Не нашли: ноль записан при проведении */
  auto_zero: number;
  updated_by: string;
  updated_at: string;
}

export interface StocktakeDetails {
  stocktake: Stocktake;
  items: StocktakeItem[];
  /** Собрано по накладным, но ещё не выдано: товар стоит отдельно от своей полки */
  picked: { product_id: number; qty: number }[];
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

/** Приложение для Android и ТСД, собранное на этом компьютере (android/release) */
export interface AndroidAppInfo {
  versionCode: number;
  versionName: string;
  size: number;
  builtAt: string;
  url: string;
}

export interface BootstrapPayload {
  settings: Settings;
  products: Product[];
  clients: Client[];
  clientPrices: ClientPrice[];
  networkUrls: NetworkUrl[];
  /** null — приложение ещё не собирали (build-android.bat) */
  androidApp?: AndroidAppInfo | null;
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
  totalSupplierDebt?: number;
  grossProfit?: number;
  profitSalesCovered?: number;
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
