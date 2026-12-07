// The kitchen display (spec: docs/specs/stage-3-kitchen-display.md, design #11 KDS): full screen, no
// sign-in or PIN; the browser's kitchen_display device cookie decides what it shows. Loads on demand.
import { createFileRoute } from '@tanstack/react-router'
import { KitchenDisplay } from '@/components/kitchen/kitchen-display'

export const Route = createFileRoute('/kitchen')({ component: KitchenDisplay })
