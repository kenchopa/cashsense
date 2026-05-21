/**
 * Transaction detail screen — fully delegates to `<TransactionDetail />`
 * which reads `:id` from the route and `?edit` from the query string.
 */

import { TransactionDetail } from "@/components/transactions/TransactionDetail";

export function TransactionDetailScreen() {
  return <TransactionDetail />;
}
