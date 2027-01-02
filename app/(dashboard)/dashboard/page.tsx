'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  Users,
  Calendar,
  Receipt,
  TrendingUp,
  AlertCircle,
  ArrowUpRight,
  ArrowDownRight,
  Package,
} from 'lucide-react'
import Link from 'next/link'
import { Charts } from '@/components/charts/charts'
import { InsightsPanel } from '@/components/ai/insights-panel'
import { CHART_COLORS } from '@/lib/chart-theme'
import { useClinicFormatters } from '@/components/i18n/clinic-locale-provider'
import { cn } from '@/lib/utils'
import { formatTime } from '@/lib/appointment-utils'
import { useRole } from '@/components/layout/role-context'
import { getNavigationForRole } from '@/config/nav'
import { seesCharges } from '@/lib/patient-privacy'

interface DashboardStats {
  /** 'none': the money is left out, for a role without Billing or Reports. */
  moneyAccess: 'full' | 'none'
  overview: {
    totalPatients: number
    newPatientsThisMonth: number
    patientGrowth: number
    todayAppointments: number
    thisMonthAppointments: number
    appointmentGrowth: number
    pendingAppointments: number
    pendingAppointmentsToday: number
    completedAppointmentsToday: number
    thisMonthRevenue?: number
    todayRevenue?: number
    revenueGrowth?: number
    pendingPayments?: number
    totalRevenue?: number
  }
  charts: {
    last7DaysRevenue?: Array<{ date: string; revenue: number }>
    last6MonthsRevenue?: Array<{ month: string; revenue: number }>
    appointmentsByStatus: Array<{ status: string; count: number }>
    topProcedures: Array<{ name: string; count: number; revenue?: number }>
  }
  recentActivity: {
    upcomingAppointments: Array<{
      id: string
      patientName: string
      doctorName: string
      date: string
      time: string
      type: string
      status: string
    }>
    lowStockItems: Array<{
      id: string
      name: string
      currentStock: number
      minimumStock: number
      unit: string
    }>
  }
}

export default function DashboardPage() {
  const t = useTranslations('dashboard')
  const tStatus = useTranslations('appointments.status')
  const {
    formatCurrency: fmtCurrency,
    formatNumber,
    formatDate,
    currencySymbol,
  } = useClinicFormatters()
  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const role = useRole()
  // Known before the figures are, so that the page doesn't jump
  const withMoney = stats ? stats.moneyAccess !== 'none' : !role || seesCharges(role)
  // A link that the person's menu doesn't have would only lead back here
  const menu = role
    ? getNavigationForRole(role).flatMap((s) => s.items.map((item) => item.href))
    : null
  const inMenu = (href: string) => !menu || menu.includes(href)

  useEffect(() => {
    fetchDashboardStats()
  }, [])

  const fetchDashboardStats = async () => {
    try {
      setLoading(true)
      const response = await fetch('/api/dashboard/stats')

      if (!response.ok) {
        throw new Error(t('failedSubtitle'))
      }

      const data = await response.json()
      setStats(data.data)
    } catch (err: any) {
      console.error('Error fetching dashboard stats:', err)
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const formatCurrency = (amount: number) => fmtCurrency(amount, { maximumFractionDigits: 0 })

  const getGrowthIcon = (growth: number) => {
    if (growth > 0) return <ArrowUpRight className="h-4 w-4 text-green-600" />
    if (growth < 0) return <ArrowDownRight className="h-4 w-4 text-red-600" />
    return null
  }

  const getGrowthColor = (growth: number) => {
    if (growth > 0) return 'text-green-600'
    if (growth < 0) return 'text-red-600'
    return 'text-muted-foreground'
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
          <p className="text-muted-foreground">{t('loadingSubtitle')}</p>
        </div>
        <div className={cn('grid gap-4 md:grid-cols-2', withMoney && 'lg:grid-cols-4')}>
          {(withMoney ? [1, 2, 3, 4] : [1, 2]).map((i) => (
            <Card key={i}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <div className="h-4 w-24 bg-muted rounded animate-pulse" />
              </CardHeader>
              <CardContent>
                <div className="h-8 w-16 bg-muted rounded animate-pulse mb-2" />
                <div className="h-3 w-32 bg-muted rounded animate-pulse" />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    )
  }

  if (error || !stats) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
          <p className="text-muted-foreground text-red-600">{t('failedSubtitle')}</p>
        </div>
        <Card className="border-red-200">
          <CardContent className="pt-6">
            <div className="flex items-center gap-2 text-red-600">
              <AlertCircle className="h-5 w-5" />
              <p>{error || t('genericError')}</p>
            </div>
            <Button onClick={fetchDashboardStats} className="mt-4">
              {t('retry')}
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const revenueGrowth = stats.overview.revenueGrowth ?? 0
  const { last7DaysRevenue, last6MonthsRevenue } = stats.charts

  return (
    <div className="space-y-6">
      {/* Welcome message */}
      <div>
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground">{t('welcomeSubtitle')}</p>
      </div>

      {/* AI Insights */}
      <InsightsPanel />

      {/* Stats cards */}
      <div className={cn('grid gap-4 md:grid-cols-2', withMoney && 'lg:grid-cols-4')}>
        {/* Total Patients */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t('totalPatients')}</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatNumber(stats.overview.totalPatients)}</div>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              {getGrowthIcon(stats.overview.patientGrowth)}
              <span className={getGrowthColor(stats.overview.patientGrowth)}>
                {stats.overview.patientGrowth > 0 ? '+' : ''}
                {stats.overview.patientGrowth.toFixed(1)}%
              </span>
              <span className="text-muted-foreground">{t('fromLastMonth')}</span>
            </div>
          </CardContent>
        </Card>

        {/* Today's Appointments */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t('todayAppointments')}</CardTitle>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.overview.todayAppointments}</div>
            <p className="text-xs text-muted-foreground">
              {t('completedPending', {
                completed: stats.overview.completedAppointmentsToday,
                pending: stats.overview.pendingAppointmentsToday,
              })}
            </p>
          </CardContent>
        </Card>

        {/* This Month Revenue */}
        {withMoney && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{t('thisMonthRevenue')}</CardTitle>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatCurrency(stats.overview.thisMonthRevenue ?? 0)}
              </div>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                {getGrowthIcon(revenueGrowth)}
                <span className={getGrowthColor(revenueGrowth)}>
                  {revenueGrowth > 0 ? '+' : ''}
                  {revenueGrowth.toFixed(1)}%
                </span>
                <span className="text-muted-foreground">{t('fromLastMonth')}</span>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Pending Payments */}
        {withMoney && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{t('pendingPayments')}</CardTitle>
              <Receipt className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatCurrency(stats.overview.pendingPayments ?? 0)}
              </div>
              <p className="text-xs text-muted-foreground">{t('outstandingReceivables')}</p>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Charts and Activity */}
      <div className="grid gap-4 lg:grid-cols-7">
        {/* Revenue Chart */}
        {withMoney && (
          <Card className="lg:col-span-4">
            <CardHeader>
              <CardTitle>{t('revenueOverview')}</CardTitle>
              <CardDescription>{t('last7Days')}</CardDescription>
            </CardHeader>
            <CardContent className="pl-2">
              {last7DaysRevenue && last7DaysRevenue.length > 0 ? (
                <Charts height={300}>
                  {({
                    LineChart,
                    Line,
                    XAxis,
                    YAxis,
                    CartesianGrid,
                    Tooltip,
                    Legend,
                    ResponsiveContainer,
                  }) => (
                    <ResponsiveContainer width="100%" height={300}>
                      <LineChart
                        data={last7DaysRevenue.map((item: any) => ({
                          date: formatDate(item.date, {
                            year: undefined,
                            day: '2-digit',
                            month: 'short',
                          }),
                          revenue: Number(item.revenue),
                        }))}
                        margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="date" />
                        <YAxis />
                        <Tooltip
                          formatter={(value) =>
                            typeof value === 'number' ? formatCurrency(value) : ''
                          }
                          labelStyle={{ color: 'inherit' }}
                        />
                        <Legend />
                        <Line
                          type="monotone"
                          dataKey="revenue"
                          stroke="hsl(var(--primary))"
                          strokeWidth={2}
                          activeDot={{ r: 8 }}
                          name={t('revenue')}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  )}
                </Charts>
              ) : (
                <p className="text-muted-foreground text-center py-8">{t('noRevenueData')}</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Upcoming Appointments */}
        <Card className={withMoney ? 'lg:col-span-3' : 'lg:col-span-7'}>
          <CardHeader>
            <CardTitle>{t('upcomingAppointments')}</CardTitle>
            <CardDescription>{t('next5')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {stats.recentActivity.upcomingAppointments &&
              stats.recentActivity.upcomingAppointments.length > 0 ? (
                stats.recentActivity.upcomingAppointments.map((apt) => (
                  <div key={apt.id} className="flex items-start gap-3 text-sm">
                    <Calendar className="h-4 w-4 mt-0.5 text-muted-foreground" />
                    <div className="flex-1 space-y-1">
                      <p className="font-medium">{apt.patientName}</p>
                      <p className="text-muted-foreground text-xs">
                        {formatDate(apt.date)}, {formatTime(apt.time)} • {apt.doctorName}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground text-center py-8">{t('noUpcoming')}</p>
              )}
            </div>
            <Link href="/appointments">
              <Button variant="outline" className="w-full mt-4">
                {t('viewAllAppointments')}
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Appointment Status Chart */}
      <div className={cn('grid gap-4', withMoney && 'md:grid-cols-2')}>
        <Card>
          <CardHeader>
            <CardTitle>{t('appointmentsByStatus')}</CardTitle>
            <CardDescription>{t('thisMonthDistribution')}</CardDescription>
          </CardHeader>
          <CardContent>
            {stats.charts.appointmentsByStatus && stats.charts.appointmentsByStatus.length > 0 ? (
              <Charts height={300}>
                {({ PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer }) => (
                  <ResponsiveContainer width="100%" height={300}>
                    <PieChart>
                      <Pie
                        data={stats.charts.appointmentsByStatus.map((item: any) => ({
                          name: tStatus.has(item.status) ? tStatus(item.status) : item.status,
                          value: item.count,
                        }))}
                        cx="50%"
                        cy="50%"
                        labelLine={false}
                        label={({ name, percent }) =>
                          `${name}: ${percent ? (percent * 100).toFixed(0) : 0}%`
                        }
                        outerRadius={80}
                        fill="#8884d8"
                        dataKey="value"
                      >
                        {stats.charts.appointmentsByStatus.map((_: unknown, index: number) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={CHART_COLORS[index % CHART_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </Charts>
            ) : (
              <p className="text-muted-foreground text-center py-8">{t('noAppointmentData')}</p>
            )}
          </CardContent>
        </Card>

        {/* Monthly Revenue Trend */}
        {withMoney && (
          <Card>
            <CardHeader>
              <CardTitle>{t('monthlyRevenueTrend')}</CardTitle>
              <CardDescription>{t('last6Months')}</CardDescription>
            </CardHeader>
            <CardContent>
              {last6MonthsRevenue && last6MonthsRevenue.length > 0 ? (
                <Charts height={300}>
                  {({
                    BarChart,
                    Bar,
                    XAxis,
                    YAxis,
                    CartesianGrid,
                    Tooltip,
                    Legend,
                    ResponsiveContainer,
                  }) => (
                    <ResponsiveContainer width="100%" height={300}>
                      <BarChart
                        data={last6MonthsRevenue.map((item: any) => ({
                          month: item.month,
                          revenue: Number(item.revenue),
                        }))}
                        margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="month" />
                        <YAxis />
                        <Tooltip
                          formatter={(value) =>
                            typeof value === 'number' ? formatCurrency(value) : ''
                          }
                        />
                        <Legend />
                        <Bar dataKey="revenue" fill="hsl(var(--primary))" name={t('revenue')} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </Charts>
              ) : (
                <p className="text-muted-foreground text-center py-8">{t('noRevenueData')}</p>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Bottom Row */}
      <div className="grid gap-4 lg:grid-cols-7">
        {/* Top Procedures */}
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>{t('topProcedures')}</CardTitle>
            <CardDescription>{t('mostCommon')}</CardDescription>
          </CardHeader>
          <CardContent>
            {stats.charts.topProcedures && stats.charts.topProcedures.length > 0 ? (
              <Charts height={300}>
                {({
                  BarChart,
                  Bar,
                  XAxis,
                  YAxis,
                  CartesianGrid,
                  Tooltip,
                  Legend,
                  ResponsiveContainer,
                }) => (
                  <ResponsiveContainer width="100%" height={300}>
                    <BarChart
                      data={stats.charts.topProcedures.map((proc: any) => ({
                        name:
                          proc.name.length > 20 ? proc.name.substring(0, 20) + '...' : proc.name,
                        count: Number(proc.count),
                        ...(withMoney && { revenue: Number(proc.revenue) }),
                      }))}
                      margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis yAxisId="left" orientation="left" stroke="hsl(var(--chart-1))" />
                      {withMoney && (
                        <YAxis yAxisId="right" orientation="right" stroke="hsl(var(--chart-2))" />
                      )}
                      <Tooltip
                        formatter={(value, _name, item) => {
                          if (typeof value !== 'number') return ''
                          // Match on dataKey, not name: the <Bar> sets a display
                          // name ("Revenue (₹)"), and that is what recharts passes
                          // as `name`, so comparing it to 'revenue' never matched.
                          if (item?.dataKey === 'revenue') return formatCurrency(value)
                          return value
                        }}
                      />
                      <Legend />
                      <Bar yAxisId="left" dataKey="count" fill="#8884d8" name={t('count')} />
                      {withMoney && (
                        <Bar
                          yAxisId="right"
                          dataKey="revenue"
                          fill="#82ca9d"
                          name={t('revenueWithCurrency', { currency: currencySymbol })}
                        />
                      )}
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </Charts>
            ) : (
              <p className="text-muted-foreground text-center py-8">{t('noProcedureData')}</p>
            )}
          </CardContent>
        </Card>

        {/* Low Stock Alerts */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Package className="h-5 w-5" />
              {t('lowStockAlerts')}
            </CardTitle>
            <CardDescription>{t('belowMinimum')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {stats.recentActivity.lowStockItems &&
              stats.recentActivity.lowStockItems.length > 0 ? (
                stats.recentActivity.lowStockItems.map((item) => (
                  <div key={item.id} className="flex items-center justify-between text-sm">
                    <div className="flex-1">
                      <p className="font-medium">{item.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {t('minStock', { min: item.minimumStock, unit: item.unit })}
                      </p>
                    </div>
                    <div className="text-red-600 font-medium">
                      {item.currentStock} {item.unit}
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground text-center py-8">{t('allInStock')}</p>
              )}
            </div>
            {inMenu('/inventory') && (
              <Link href="/inventory">
                <Button variant="outline" className="w-full mt-4">
                  {t('viewInventory')}
                </Button>
              </Link>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Quick Actions */}
      <Card>
        <CardHeader>
          <CardTitle>{t('quickActions')}</CardTitle>
          <CardDescription>{t('commonTasks')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4">
          <Link
            href="/patients/new"
            className="flex items-center gap-4 rounded-lg border p-4 transition-colors hover:bg-accent"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
              <Users className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="font-medium">{t('addPatient')}</p>
              <p className="text-sm text-muted-foreground">{t('registerNew')}</p>
            </div>
          </Link>
          <Link
            href="/appointments/new"
            className="flex items-center gap-4 rounded-lg border p-4 transition-colors hover:bg-accent"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
              <Calendar className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="font-medium">{t('bookAppointment')}</p>
              <p className="text-sm text-muted-foreground">{t('scheduleVisit')}</p>
            </div>
          </Link>
          {inMenu('/billing') && (
            <Link
              href="/billing"
              className="flex items-center gap-4 rounded-lg border p-4 transition-colors hover:bg-accent"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                <Receipt className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="font-medium">{t('createInvoice')}</p>
                <p className="text-sm text-muted-foreground">{t('billPatient')}</p>
              </div>
            </Link>
          )}
          {inMenu('/reports') && (
            <Link
              href="/reports"
              className="flex items-center gap-4 rounded-lg border p-4 transition-colors hover:bg-accent"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10">
                <TrendingUp className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="font-medium">{t('viewReports')}</p>
                <p className="text-sm text-muted-foreground">{t('analytics')}</p>
              </div>
            </Link>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
