export const ReferenceType = {
  GOODS_RECEIPT: 'GOODS_RECEIPT',
  STOCK_TRANSFER: 'STOCK_TRANSFER',
  SALES_ORDER: 'SALES_ORDER',
  STOCK_COUNT: 'STOCK_COUNT',
  SALES_RETURN: 'SALES_RETURN',
  PURCHASE_RETURN: 'PURCHASE_RETURN',
  EXTERNAL: 'EXTERNAL',
} as const;

export type ReferenceType = (typeof ReferenceType)[keyof typeof ReferenceType];
