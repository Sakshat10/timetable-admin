import type { Metadata } from "next"
import { CalendarClock, School, ShieldCheck, TrendingUp } from "lucide-react"
import { LoginForm } from "@/components/auth/login-form"

export const metadata: Metadata = { title: "Sign in" }

const highlights = [
  { icon: School, text: "Create and manage registered schools" },
  { icon: TrendingUp, text: "Track subscriptions, usage and growth" },
  { icon: ShieldCheck, text: "Monitor platform health in one place" },
]

export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <aside className="hidden flex-col justify-between bg-primary p-10 text-primary-foreground lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-primary-foreground/10">
            <CalendarClock className="size-5" aria-hidden="true" />
          </span>
          <span className="text-lg font-semibold tracking-tight">Timetable Maker</span>
        </div>
        <div className="space-y-6">
          <h2 className="max-w-md text-3xl font-semibold tracking-tight text-balance">The control panel for your timetable platform.</h2>
          <ul className="space-y-3 text-sm text-primary-foreground/80">
            {highlights.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3">
                <Icon className="size-4" aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-primary-foreground/60">Private platform-owner access only.</p>
      </aside>

      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm space-y-8">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 lg:hidden">
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <CalendarClock className="size-4.5" aria-hidden="true" />
              </span>
              <span className="text-base font-semibold tracking-tight">Timetable Maker</span>
            </div>
            <h1 className="text-2xl font-semibold tracking-tight">Owner sign in</h1>
            <p className="text-sm text-muted-foreground">Sign in to the platform owner console.</p>
          </div>
          <LoginForm />
        </div>
      </main>
    </div>
  )
}
