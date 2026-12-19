// The clock-in screen (spec: docs/specs/stage-5-rosters.md, design #44): full screen, no sign-in; the
// browser's device cookie decides the hotel, and each person proves who they are with their clock-in
// PIN. Loads on demand.
import { createFileRoute } from '@tanstack/react-router'
import { ClockScreen } from '@/components/rosters/clock-screen'

export const Route = createFileRoute('/clock')({ component: ClockScreen })
