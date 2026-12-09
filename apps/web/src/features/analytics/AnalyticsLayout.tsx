import type { ComponentProps } from 'react'
import { Layout } from '@/components/Layout'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { ReportSourceNote } from './ReportSourceNote'
import './analyticsLayout.css'

/**
 * serverSource — у браузері звіт рахує сервер: підпис «серверна копія станом на …». На касі ABC і «Прибутковість» рахує
 * головний ПК (useReportRows → catalog.analytics), тож 09.12.2026 там підпис «локальна база» замість хибного «серверна копія».
 */
export function AnalyticsLayout({ serverSource = false, ...props }: ComponentProps<typeof Layout> & { serverSource?: boolean }) {
  return <Layout {...props} contentClassName="analytics-content">
    <ReportSourceNote local={isDesktopRuntime()} server={serverSource && !isDesktopRuntime()} />
    {props.children}
  </Layout>
}
