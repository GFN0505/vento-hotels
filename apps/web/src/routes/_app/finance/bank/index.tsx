// Finance › Bank (Stage 5 brick 7): the company bank accounts to reconcile.
import { createFileRoute } from '@tanstack/react-router'
import { BankAccountsPage } from '@/components/bank/accounts-page'

export const Route = createFileRoute('/_app/finance/bank/')({
  staticData: { title: 'Bank' },
  component: BankAccountsPage,
})
