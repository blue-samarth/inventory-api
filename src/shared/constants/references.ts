export const ReferenceType = {
  GOODS_RECEIPT: 'GOODS_RECEIPT',
  STOCK_TRANSFER: 'STOCK_TRANSFER',
  SALES_ORDER: 'SALES_ORDER',
  EXTERNAL: 'EXTERNAL',
} as const;

export type ReferenceType = (typeof ReferenceType)[keyof typeof ReferenceType];
