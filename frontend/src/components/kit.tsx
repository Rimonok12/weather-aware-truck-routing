import { useId } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Moon, Sun } from 'lucide-react'

import type { Theme } from '@/lib/theme'
import { cn } from '@/lib/utils'

interface SegmentedProps<T extends string | number> {
  value: T
  options: { value: T; label: React.ReactNode }[]
  onChange: (value: T) => void
  ariaLabel: string
  size?: 'sm' | 'md'
  className?: string
}

/** Segmented control with a sliding selection pill. */
export function Segmented<T extends string | number>({ value, options, onChange, ariaLabel, size = 'md', className }: SegmentedProps<T>) {
  const id = useId()
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn('relative grid gap-0.5 rounded-xl border border-line bg-fill p-0.5', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'press relative z-0 rounded-[10px] tabular outline-none focus-visible:ring-2 focus-visible:ring-ring',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'py-1.5 text-sm',
              active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                className="absolute inset-0 -z-10 rounded-[10px] bg-seg shadow-[0_1px_2px_rgba(15,23,42,0.08),0_0_0_1px_var(--line)]"
                transition={{ type: 'spring', stiffness: 520, damping: 38 }}
              />
            )}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const dark = theme === 'dark'
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={dark ? 'Light mode' : 'Dark mode'}
      className="press relative flex h-8 w-[58px] items-center rounded-full border border-line bg-fill p-0.5"
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 600, damping: 34 }}
        className={cn('grid size-7 place-items-center rounded-full bg-seg shadow-[0_1px_3px_rgba(15,23,42,0.18)]', dark ? 'ml-auto' : '')}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={theme}
            initial={{ rotate: -90, scale: 0.4, opacity: 0 }}
            animate={{ rotate: 0, scale: 1, opacity: 1 }}
            exit={{ rotate: 90, scale: 0.4, opacity: 0 }}
            transition={{ duration: 0.22 }}
            className="grid place-items-center"
          >
            {dark ? <Moon className="size-3.5 text-sky-300" /> : <Sun className="size-3.5 text-amber-500" />}
          </motion.span>
        </AnimatePresence>
      </motion.span>
    </button>
  )
}

/** Section label used across the sidebar. */
export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase', className)}>{children}</div>
}
