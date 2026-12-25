// The 60-second walk-in (design #6 WalkIn; spec "Walk-in"): a hotel page. Tonight to the departure
// for the party; 1 Room type (rooms left every night, ready rooms now, the first room picked), 2 Rate
// (plans open to anyone, the hotel's base plan first; Change rate is brick 4's discount, over the
// limit brick 5's approval), 3 Guest (phone finds returning guests, the registration and the ID
// photo), then the total with its tax lines and Check in to 302 (⌘↵): booked and checked in in one
// transaction. Online only: it needs live availability. The timer runs from opening.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { PaymentRequestView } from '@vento/shared'
import {
  type ApprovalView,
  type AvailabilityRoomType,
  addDays,
  type BookablePlan,
  breaksFor,
  type CreateReservationInput,
  dec,
  faultWords,
  formatMoney,
  type GuestMatch,
  newId,
  nightsBetween,
  type Property,
  type RoomOption,
  rangeLabel,
  toAmount,
  UNDO_SECONDS,
} from '@vento/shared'
import { AlertTriangle, Check, Clock3, LogIn, Search, WifiOff } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApprovalPrompt } from '@/components/approvals/approval-prompt'
import {
  amountFor,
  clean,
  isPaystackLine,
  type Line,
  linesFigures,
  takeLabel,
} from '@/components/folio/format'
import {
  firstProblem,
  type LineProblems,
  linesProblems,
  newLine,
  PaymentLines,
  toInput as paymentInput,
} from '@/components/folio/payment-lines'
import { BlacklistBanner, useBlockedAt } from '@/components/guests/blacklist-banner'
import { PaystackRequestPanel } from '@/components/paystack/request-panel'
import { limitsOf } from '@/components/reservations/discount-limits'
import { DiscountPanel, EMPTY_DISCOUNT } from '@/components/reservations/discount-panel'
import type { DiscountDraft } from '@/components/reservations/new/booking-draft'
import {
  discountInput as bookingDiscountInput,
  discountProblems,
  RESTRICTION_WORDS,
  restrictionLabel,
} from '@/components/reservations/new/booking-model'
import { Message } from '@/components/rooms/message'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useLeaveGuard, useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { SelectField } from '@/components/ui/select-field'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { errorCode, errorData, isConnectionProblem, problemMessage } from '@/lib/errors'
import { afterRender, focusFirstInvalid } from '@/lib/forms'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { FinishLaterToggle } from './finish-later-toggle'
import { IdPhoto, type IdPhotoChoice } from './id-photo'
import { type PayLater, PayLaterDialog, usePayLaterWait } from './pay-later'
import { printPdf, printPreferred, rememberPrint } from './print-card'
import { RegistrationFields } from './registration-form'
import {
  deskTime,
  emptyRegistration,
  fromPrevious,
  laterRules,
  problemsOf,
  type RegistrationForm,
  toInput,
} from './registration-model'
import { alreadyBookedWords, onFileLine } from './returning-words'
import { footerWords, walkInProblems } from './walk-in-checks'
import { keptRoom, typedDeparture } from './walk-in-dates'
import { clearWalkInDraft, saveWalkInDraft, walkInDraftFor } from './walk-in-draft'
import { walkInPlan } from './walk-in-plan'

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const STATUS_WORD = { inspected: 'Inspected', clean: 'Clean', dirty: 'Dirty' } as const

export function WalkInPage() {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('Walk-in')
  if (me.isPending || !scope) return null
  if (!me.can('stay.check_in') || !me.can('reservation.manage')) {
    return (
      <NoAccess
        what="walk-ins"
        ask="Only front desk, GMs and the owner can check guests in. Ask your GM."
      />
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Walk-in" scope="pick" />
        <PickHotel title="Walk-ins are per hotel. Pick a hotel." />
      </div>
    )
  }
  return <HotelWalkIn key={scope.hotel.id} hotel={scope.hotel} />
}

function HotelWalkIn({ hotel }: { hotel: Property }) {
  const online = useOnline()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const me = useMe()
  const arrival = hotel.businessDate
  // P2-9: what was typed before leaving the page comes back (in memory only; walk-in-draft.ts).
  const [restored] = useState(() => walkInDraftFor(hotel.id, arrival))
  const [departure, setDeparture] = useState(restored?.departure ?? addDays(arrival, 1))
  const [adults, setAdults] = useState(restored?.adults ?? 1)
  const [children, setChildren] = useState(restored?.children ?? 0)
  const [changing, setChanging] = useState(false)
  const [typeId, setTypeId] = useState<string | undefined>(restored?.typeId)
  const [roomId, setRoomId] = useState<string | undefined>(restored?.roomId)
  const [pickingRoom, setPickingRoom] = useState(false)
  const [planId, setPlanId] = useState<string | undefined>(restored?.planId)
  // Booking through a restriction (a closed date) needs a reason, as on the booking sheet. A minimum
  // stay never applies to a walk-in (decision 0054).
  const [restrictionReason, setRestrictionReason] = useState(restored?.restrictionReason ?? '')
  const [discount, setDiscount] = useState<DiscountDraft | null>(restored?.discount ?? null)
  const [discountJustOpened, setDiscountJustOpened] = useState(false)
  const [phone, setPhone] = useState(restored?.phone ?? '')
  const [match, setMatch] = useState<GuestMatch | null>(restored?.match ?? null)
  const blockedAt = useBlockedAt(hotel, Boolean(match?.blacklistReason))
  const [form, setForm] = useState<RegistrationForm>(
    () => restored?.form ?? emptyRegistration({ firstName: '', lastName: '', nationality: 'NG' }),
  )
  const [photo, setPhoto] = useState<IdPhotoChoice>({ kind: 'none' })
  const [finishLater, setFinishLater] = useState(false)
  const [print, setPrint] = useState(printPreferred)
  const [submitted, setSubmitted] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [prompt, setPrompt] = useState(false)
  const [approval, setApproval] = useState<ApprovalView | null>(null)
  // Brick 10's Payment card: lines on the person's open shift, or Pay later with a reason.
  const payOptions = useQuery(
    orpc.payments.options.queryOptions({ input: { propertyId: hotel.id } }),
  )
  const [payLines, setPayLines] = useState<Line[]>([])
  const [payProblems, setPayProblems] = useState<Record<string, LineProblems | undefined>>({})
  // Brick 13b: what the Payment card leaves not covered needs Pay later approved by a GM or finance
  // (or the person's own `stay.pay_later`), with a reason.
  const [payLater, setPayLater] = useState<PayLater>()
  const [askingPayLater, setAskingPayLater] = useState(false)
  const wait = usePayLaterWait(setPayLater)
  // Brick 11b: a walk-in paying through Paystack is checked in, then the account or QR shows here.
  const [paystackShown, setPaystackShown] = useState<PaymentRequestView | null>(null)
  const paystackLine = payLines.find((line) => isPaystackLine(line, payOptions.data, online))
  const key = useRef(newId())
  // Brick 11b: the Paystack request's id goes with the check-in's key (a resend is the same one).
  const paystackRequestId = useRef(newId())
  const documentId = useRef(newId())
  const opened = useRef(Date.now())
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = setInterval(
      () => setSeconds(Math.round((Date.now() - opened.current) / 1000)),
      1000,
    )
    return () => clearInterval(timer)
  }, [])
  const touched = Boolean(typeId || phone || form.lastName || photo.kind !== 'none')
  // Changing hotel or leaving asks first (UX standard: the leave guard), in the page's own bar.
  const [leaving, setLeaving] = useState<{ go: () => void }>()
  const keepGoing = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (leaving) keepGoing.current?.focus()
  }, [leaving])
  const discard = (go: () => void) => {
    const gone = () => {
      clearWalkInDraft()
      go()
    }
    return touched ? setLeaving({ go: gone }) : gone()
  }
  // Once checked in, nothing is saved again (the page may stay for Paystack).
  const finished = useRef(false)
  useEffect(() => {
    if (!touched || finished.current) return
    saveWalkInDraft({
      hotelId: hotel.id,
      arrival,
      departure,
      adults,
      children,
      typeId,
      roomId,
      planId,
      restrictionReason,
      discount,
      phone,
      match,
      form,
    })
  }, [
    touched,
    hotel.id,
    arrival,
    departure,
    adults,
    children,
    typeId,
    roomId,
    planId,
    restrictionReason,
    discount,
    phone,
    match,
    form,
  ])
  useLeaveGuard(touched ? (proceed) => setLeaving({ go: proceed }) : undefined)

  const party = { adults, children }
  const availability = useQuery({
    ...orpc.reservations.availability.queryOptions({
      input: { propertyId: hotel.id, arrival, departure, ...party },
    }),
    enabled: online,
  })
  const options = useQuery({
    ...orpc.walkIn.options.queryOptions({ input: { propertyId: hotel.id, departure, ...party } }),
    enabled: online,
  })
  const rules = useQuery({
    ...orpc.ruleSets.current.queryOptions({ input: { propertyId: hotel.id } }),
    enabled: online,
  })
  const types = availability.data?.roomTypes ?? []
  const roomsOf = (id: string) => options.data?.types.find((t) => t.roomTypeId === id)?.rooms ?? []
  const type = types.find((t) => t.id === typeId)
  const plans = (type?.plans ?? []).filter((plan) => plan.terms.cancellation)
  const basePlanId = options.data?.basePlanId
  // Fix brief D24: a plan the stay can book, unless one is picked.
  const plan = walkInPlan(plans, planId, basePlanId)
  const room = typeId ? roomsOf(typeId).find((r) => r.id === roomId) : undefined
  // P2-2: the room picked before the dates or guests changed, and what became of it.
  const lastRoom = useRef<{ id: string; number: string }>(undefined)
  if (room) lastRoom.current = { id: room.id, number: room.number }
  const [roomNote, setRoomNote] = useState<string>()
  useEffect(() => {
    if (!typeId || !options.data || options.isFetching) return
    const free = options.data.types.find((t) => t.roomTypeId === typeId)?.rooms ?? []
    const previous = lastRoom.current
    if (!previous || free.some((r) => r.id === roomId)) return
    const kept = keptRoom(previous, free)
    if (kept.kind === 'kept') return setRoomId(kept.roomId)
    setRoomId(kept.kind === 'moved' ? kept.roomId : undefined)
    if (kept.kind === 'none') lastRoom.current = undefined
    setRoomNote(kept.message)
  }, [options.data, options.isFetching, typeId, roomId])

  // A type picked: its first room by brick 7's order (Inspected, Clean, then Dirty).
  const pickType = (next: AvailabilityRoomType) => {
    setTypeId(next.id)
    setRoomId(roomsOf(next.id)[0]?.id)
    setRoomNote(undefined)
    setPlanId(undefined)
    setPickingRoom(false)
  }
  // P2-3/P2-4: the same discount rules as New reservation; a value the server would refuse is
  // shown on the field and never sent for a quote.
  const limits = limitsOf(availability.data)
  // Before a quote only the value's form can be checked; against the plan's prices, after it.
  const formProblem = discount?.value.trim()
    ? discountProblems(discount, undefined, limits).value
    : undefined
  const discountInput = formProblem ? undefined : bookingDiscountInput(discount ?? undefined)
  const quote = useQuery({
    ...orpc.reservations.quote.queryOptions({
      input: {
        propertyId: hotel.id,
        roomTypeId: typeId ?? '',
        ratePlanId: plan?.ratePlanId ?? '',
        arrival,
        departure,
        ...party,
        nationality: form.nationality || undefined,
        ...(discountInput ? { discount: discountInput } : {}),
      },
    }),
    enabled: online && Boolean(typeId && plan),
    retry: false,
  })
  const total = quote.data?.totals.total
  // The discount panel keeps the last price while a new one loads, so it never blinks away.
  const lastQuote = useRef(quote.data)
  if (quote.data) lastQuote.current = quote.data
  const shownQuote = typeId ? (quote.data ?? lastQuote.current) : undefined
  const discountIssues = discount ? discountProblems(discount, quote.data, limits) : {}
  const discountProblem = discount?.value.trim() ? discountIssues.value : undefined
  // The first line follows the stay total (a different room or rate changes it).
  useEffect(() => {
    if (!payOptions.data || !total) return
    setPayLines((lines) =>
      lines.length === 0
        ? [newLine(payOptions.data, total, online)]
        : lines.length === 1 && lines[0]
          ? [{ ...lines[0], amount: amountFor(lines[0].tender, total, payOptions.data) }]
          : lines,
    )
  }, [payOptions.data, total, online])

  // Brick 13b: cash, POS and Paystack count; a transfer typed here doesn't (nobody has seen it).
  const shiftOpen = Boolean(payOptions.data?.shift)
  const payFigures = linesFigures(payLines, payOptions.data, total ?? '0.00')
  const brought = shiftOpen
    ? payLines.reduce(
        (sum, line, i) =>
          isPaystackLine(line, payOptions.data, online)
            ? sum.plus(clean(line.amount) || '0')
            : line.tender === 'bank_transfer'
              ? sum
              : sum.plus(payFigures[i]?.appliedNgn ?? '0'),
        dec('0'),
      )
    : dec('0')
  const left = dec(total ?? '0').minus(brought)
  const notCovered = toAmount(left.greaterThan(0) ? left : dec('0'))
  const typedTransfer =
    shiftOpen &&
    payLines.some(
      (line) => line.tender === 'bank_transfer' && !isPaystackLine(line, payOptions.data, online),
    )
  const payLaterOk = Boolean(payLater && dec(payLater.amount).greaterThanOrEqualTo(notCovered))
  const needsPayLater = Boolean(total) && !dec(notCovered).isZero() && !payLaterOk
  const takesPayment = (shiftOpen && dec(brought).greaterThan(0)) || (shiftOpen && typedTransfer)

  // Phone first: finds returning guests (masked results).
  const digits = phone.replace(/\D/g, '')
  // P2-8: a returning guest's last registration fills in again, once per guest picked, and their
  // stays in house or to come show as a notice.
  const returning = useQuery({
    ...orpc.walkIn.returning.queryOptions({
      input: { propertyId: hotel.id, guestId: match?.id ?? '' },
    }),
    enabled: online && Boolean(match),
  })
  const filledFor = useRef<string | undefined>(restored?.match?.id)
  useEffect(() => {
    if (!match || !returning.data || filledFor.current === match.id) return
    filledFor.current = match.id
    setForm((was) => fromPrevious(was, returning.data.previous))
  }, [match, returning.data])
  const reusable = match ? returning.data?.previous?.reusableDocument : undefined
  const search = useQuery({
    ...orpc.guests.search.queryOptions({ input: { q: phone.trim() } }),
    enabled: online && digits.length >= 7 && !match,
  })
  const fullRules = rules.data
    ? {
        lead: {
          required: rules.data.rules
            .filter((r) => r.audience === 'all' && r.required)
            .map((r) => r.field),
          optional: rules.data.rules
            .filter((r) => r.audience === 'all' && !r.required)
            .map((r) => r.field),
        },
        foreign: {
          required: rules.data.rules
            .filter((r) => r.audience !== 'all' && r.required)
            .map((r) => r.field),
          optional: rules.data.rules
            .filter((r) => r.audience !== 'all' && !r.required)
            .map((r) => r.field),
        },
      }
    : { lead: { required: [], optional: [] }, foreign: { required: [], optional: [] } }
  // Finish details later (paper-first): the phone and the name now, the rest from the card later.
  const ruleLists = finishLater ? laterRules(fullRules) : fullRules
  const photoRequired = ruleLists.lead.required.includes('id_document')
  const passport = { arrival, canAccept: me.can('guest.expired_passport') }
  const problems = problemsOf(form, ruleLists, passport)
  const photoProblem =
    photoRequired && photo.kind === 'none' ? 'Take a photo of the ID, or upload a scan.' : undefined
  const nights = nightsBetween(arrival, departure)
  const overLimit = Boolean(quote.data?.discount && !quote.data.discount.within)
  // Decision 0054: a walk-in's minimum stay doesn't apply; closed dates still do.
  const broken = quote.data ? breaksFor(quote.data.breaks, 'walk_in')[0] : undefined
  const reasonProblem =
    broken && restrictionReason.trim().length < 3
      ? `Give a reason for booking through ${RESTRICTION_WORDS[broken.kind]}.`
      : undefined

  const missing = walkInProblems({
    roomPicked: Boolean(room),
    phoneMissing: !phone.trim() && !match,
    registration: problems,
    photoProblem,
    reasonProblem,
    discountProblem:
      discountProblem ??
      (discount?.value.trim() && discountIssues.reason
        ? 'Pick a reason for the discount.'
        : undefined),
  })

  const booking = (): CreateReservationInput | null => {
    if (!typeId || !plan || !quote.data || !roomId) return null
    return {
      idempotencyKey: key.current,
      propertyId: hotel.id,
      guest: match
        ? { kind: 'existing', id: match.id }
        : {
            kind: 'new',
            fields: {
              ...(form.title ? { title: form.title as never } : {}),
              firstName: form.firstName.trim(),
              lastName: form.lastName.trim(),
              ...(phone.trim() ? { phone: phone.trim() } : {}),
              nationality: form.nationality,
            },
          },
      source: 'direct',
      stays: [
        {
          roomTypeId: typeId,
          ratePlanId: plan.ratePlanId,
          arrival,
          departure,
          ...party,
          quoteHash: quote.data.quoteHash,
          roomId,
          ...(discountInput ? { discount: discountInput } : {}),
          ...(broken ? { restrictionReason: restrictionReason.trim() } : {}),
          ...(approval?.status === 'approved' ? { approvalId: approval.id } : {}),
        },
      ],
    }
  }

  // `given`: Pay later just given on the person's own permission, before its state has rendered.
  // "Pay later and check in" does both in one press (bug report P1-5); nothing is kept if the
  // check-in fails, since the Pay later, the part payment and the check-in are one server call.
  async function checkIn(given?: PayLater) {
    if (saving) return
    const later = given ?? payLater
    const laterCovers = Boolean(later && dec(later.amount).greaterThanOrEqualTo(notCovered))
    setSubmitted(true)
    if (!online) return setFailure('Walk-ins need a connection to check live availability.')
    // P2-7: every field with a problem is marked, and the screen goes to the first one.
    if (missing.length || !typeId || !room) {
      setFailure(undefined)
      afterRender(() => focusFirstInvalid(document))
      return
    }
    if (overLimit && approval?.status !== 'approved') return setPrompt(true)
    if (takesPayment) {
      // Every problem at once, each on its field (fix brief D2, D18).
      const found = linesProblems(
        payLines,
        payOptions.data,
        total ?? '0.00',
        total ?? '0.00',
        online,
      )
      setPayProblems(found)
      const first = firstProblem(found)
      if (first) return setFailure(first)
      if (paystackLine && payLines.length > 1) {
        return setFailure('Take the other payments first, then show the account for the rest.')
      }
      if (!paystackLine && payLines.some((line) => line.tender === 'card')) {
        return setFailure(
          'Card needs Paystack and a connection. Take it on the POS terminal or by transfer.',
        )
      }
    }
    // Not covered: Pay later first (spec flow D).
    if (total && !dec(notCovered).isZero() && !laterCovers) {
      return setAskingPayLater(true)
    }
    const requestId = paystackRequestId.current
    const input = booking()
    if (!input) return
    setFailure(undefined)
    setSaving(true)
    try {
      if (photo.kind === 'file') {
        await api.registrations.uploadIdDocument({
          documentId: documentId.current,
          propertyId: hotel.id,
          contentType: photo.file.contentType,
          source: 'camera',
          data: photo.file.base64,
        })
      }
      const done = await api.walkIn.checkIn({
        booking: input,
        registrations: [toInput({ ...form, lead: true }, passport)],
        idDocument:
          photo.kind === 'file'
            ? { kind: 'uploaded', documentId: documentId.current }
            : photo.kind === 'reuse'
              ? { kind: 'reuse', documentId: photo.documentId }
              : photo.kind === 'skip'
                ? { kind: 'skip', reason: photo.reason.trim() }
                : { kind: 'none' },
        printCard: print,
        durationSeconds: seconds,
        finishLater,
        ...(!takesPayment
          ? {}
          : paystackLine
            ? {
                paystack: {
                  requestId,
                  kind: paystackLine.tender === 'card' ? ('card' as const) : ('transfer' as const),
                  applied: clean(paystackLine.amount),
                },
              }
            : { payment: { lines: paymentInput(payLines, payFigures) } }),
        ...(later && !dec(notCovered).isZero()
          ? {
              payLater: {
                reason: later.reason,
                ...(later.approvalId ? { approvalId: later.approvalId } : {}),
              },
            }
          : {}),
      })
      void queryClient.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.tapeChart.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.reservations.key() })
      finished.current = true
      clearWalkInDraft()
      if (done.cardUrl) printPdf(done.cardUrl)
      toast.success(`${done.guestName} checked in to ${done.room.number}`, {
        duration: UNDO_SECONDS * 1000,
        // P2-11: the new stay is one click away, whichever tab the front desk opens on.
        description: (
          <Link to="/folio/$stayId" params={{ stayId: done.stayId }} className="underline">
            Open the stay
          </Link>
        ),
        action: {
          label: 'Undo',
          onClick: () => {
            void api.checkIn
              .undo({ idempotencyKey: newId(), stayId: done.stayId, version: done.version })
              .then((undone) => {
                if (undone.bookingCancelled === false) {
                  toast.warning(
                    `Check-in undone. ${undone.guestName}'s booking is still open: cancel it from the reservation.`,
                  )
                } else toast.success('Walk-in undone and its booking cancelled')
                void queryClient.invalidateQueries({ queryKey: orpc.frontDesk.key() })
                void queryClient.invalidateQueries({ queryKey: orpc.tapeChart.key() })
              })
              .catch((error: unknown) => toast.error(problemMessage(error)))
          },
        },
      })
      if (paystackLine) {
        try {
          setPaystackShown(await api.paymentRequests.get({ id: requestId }))
        } catch {
          // The guest is checked in; the folio shows the request (or the reference form).
          void navigate({ to: '/folio/$stayId', params: { stayId: done.stayId } })
        }
        return
      }
      void navigate({ to: '/front-desk' })
    } catch (error) {
      if (isConnectionProblem(error as { status?: number })) {
        setFailure(
          "Can't reach Vento. Nothing was saved yet; try again when the connection is back.",
        )
        return
      }
      const code = errorCode(error)
      // The approval is bound to this walk-in's key: keep it unless it no longer covers.
      if (code !== 'NOT_COVERED') key.current = newId()
      if (code === 'PAY_LATER_APPROVAL_STALE' || code === 'APPROVAL_NOT_MATCHING') {
        setPayLater(undefined)
        key.current = newId()
      }
      paystackRequestId.current = newId()
      if (code === 'ROOM_TAKEN') {
        void options.refetch()
        const next = roomsOf(typeId).find((r) => r.id !== roomId)
        if (next) setRoomId(next.id)
        setFailure(
          `${room.number} was just taken.${next ? ` ${next.number} is ${STATUS_WORD[next.status].toLowerCase()}.` : ''}`,
        )
      } else if (code === 'SOLD_OUT') {
        void availability.refetch()
        setFailure(problemMessage(error))
      } else {
        setFailure(problemMessage(error) || String(errorData(error).code ?? ''))
      }
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        void checkIn()
      }
      if (event.key === 'Escape' && !(event.target instanceof HTMLInputElement)) {
        if (leaving) setLeaving(undefined)
        else discard(() => void navigate({ to: '/front-desk' }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const line = `Tonight · ${rangeLabel(arrival, departure, true)} · ${nights === 1 ? '1 night' : `${nights} nights`} · ${adults === 1 ? '1 adult' : `${adults} adults`}${children ? `, ${children === 1 ? '1 child' : `${children} children`}` : ''}`

  if (!online) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Walk-in" />
        <Card>
          <Message icon={WifiOff} title="Walk-ins need a connection to check live availability.">
            Arrivals already in a room can still be checked in from the Front desk list.
          </Message>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {restored ? (
        <p role="status" className="rounded-sm bg-surface-2 px-3 py-2 text-sm text-text-2">
          Your walk-in from earlier is back. Type the ID number again and take the ID photo; they
          aren't kept. <b className="font-medium">Discard</b> to start again.
        </p>
      ) : null}
      {paystackShown ? (
        <Dialog
          open
          onClose={() => void navigate({ to: '/front-desk' })}
          title="Paystack payment"
          description={`Room ${paystackShown.roomNumber ?? ''} · checked in`}
          className="max-w-[560px]"
          footer={
            <Button
              variant="primary"
              className="max-lg:h-11"
              onClick={() => void navigate({ to: '/front-desk' })}
            >
              Done
            </Button>
          }
        >
          <PaystackRequestPanel
            request={paystackShown}
            onReference={() =>
              void navigate({
                to: '/folio/$stayId',
                params: { stayId: paystackShown.stayId },
              })
            }
            onOther={() =>
              void navigate({
                to: '/folio/$stayId',
                params: { stayId: paystackShown.stayId },
              })
            }
          />
        </Dialog>
      ) : null}
      <PageHeader
        title="Walk-in"
        description={<span className="num">{line}</span>}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <span
              className="num inline-flex items-center gap-1.5 text-sm text-text-2"
              aria-live="off"
            >
              <Clock3 className="size-4" aria-hidden="true" />
              <span className="sr-only">Time at desk {deskTime(seconds)}</span>
              <span aria-hidden="true">
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
              </span>
            </span>
            <Button
              variant="ghost"
              className="max-lg:h-11"
              aria-expanded={changing}
              onClick={() => setChanging((v) => !v)}
            >
              Dates and guests
            </Button>
            <Button
              variant="ghost"
              className="max-lg:h-11"
              onClick={() => discard(() => void navigate({ to: '/front-desk' }))}
            >
              Discard <kbd className="ml-1 text-xs text-text-3 max-lg:hidden">esc</kbd>
            </Button>
          </span>
        }
      />
      {changing ? (
        <Card className="grid gap-3 p-4 sm:grid-cols-3">
          <DepartureField arrival={arrival} departure={departure} onDeparture={setDeparture} />
          <SelectField
            label="Adults"
            value={String(adults)}
            options={['1', '2', '3', '4']}
            onChange={(event) => setAdults(Number(event.target.value))}
          />
          <SelectField
            label="Children"
            value={String(children)}
            options={['0', '1', '2', '3']}
            onChange={(event) => setChildren(Number(event.target.value))}
          />
        </Card>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-3">
        <Step n={1} title="Room type" done={Boolean(room)}>
          {availability.isPending ? (
            <Lines />
          ) : (
            <ul className="flex flex-col gap-1.5">
              {types.map((t) => {
                const list = roomsOf(t.id)
                const ready = list.filter((r) => r.status !== 'dirty').length
                const disabled = !t.sellable || list.length === 0
                const words =
                  t.reason === 'too_many_guests'
                    ? `Sleeps ${t.maxAdults} ${t.maxAdults === 1 ? 'adult' : 'adults'}${t.maxChildren ? ` and ${t.maxChildren} ${t.maxChildren === 1 ? 'child' : 'children'}` : ''}`
                    : t.soldOut[0]
                      ? `Sold out ${rangeLabel(t.soldOut[0], addDays(t.soldOut[0], 1)).split('–')[0]}`
                      : ready
                        ? `${ready} ready · ${list[0]?.number ?? ''} first${list[0]?.fault ? ' · open fault' : ''}`
                        : `${t.lowest.left} left, none ready`
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-pressed={typeId === t.id}
                      onClick={() => pickType(t)}
                      className={cn(
                        'flex min-h-14 w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-60',
                        typeId === t.id
                          ? 'border-pri bg-pri-soft/60'
                          : 'border-border hover:bg-surface-2/60',
                      )}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="font-medium">{t.name}</span>
                        <span className="text-sm text-text-2">{words}</span>
                      </span>
                      <span className="num flex-none text-sm">
                        {t.from ? (
                          <>
                            {/* The lowest plan's price; the chosen rate may cost more (P2-6). */}
                            <span className="text-text-3">from</span> {naira(t.from)}{' '}
                            <span className="text-text-3">incl. taxes</span>
                          </>
                        ) : (
                          '–'
                        )}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          {submitted && !room && !roomNote ? (
            <p data-problem tabIndex={-1} className="text-sm text-ro">
              Pick a room type first.
            </p>
          ) : null}
          {roomNote ? (
            <p role="status" className="text-sm text-am">
              {roomNote}
            </p>
          ) : null}
          {room ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm">
              <span className="text-text-2">Room</span>
              <span className="num font-semibold">{room.number}</span>
              <StatusBadge tone={room.status === 'dirty' ? 'amber' : 'emerald'}>
                {STATUS_WORD[room.status]}
              </StatusBadge>
              <Button
                size="sm"
                variant="ghost"
                className="max-lg:h-11"
                onClick={() => setPickingRoom((v) => !v)}
              >
                Change
              </Button>
            </div>
          ) : null}
          {room?.status === 'dirty' ? (
            <p className="text-sm text-am">
              {room.number} is dirty. The guest can register now and get the key when it's clean.
            </p>
          ) : null}
          {pickingRoom && typeId ? (
            <RoomPicker
              rooms={roomsOf(typeId)}
              value={roomId}
              onPick={(id) => {
                setRoomId(id)
                setRoomNote(undefined)
                setPickingRoom(false)
              }}
            />
          ) : null}
        </Step>

        <Step n={2} title="Rate" done={Boolean(plan && quote.data && !reasonProblem)}>
          {!type ? (
            <p className="text-sm text-text-3">Pick a room type first.</p>
          ) : (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="sr-only">Rate plan</legend>
              {plans.map((p: BookablePlan) => (
                <label
                  key={p.ratePlanId}
                  className={cn(
                    'flex min-h-14 cursor-pointer items-center gap-3 rounded-md border px-3 py-2',
                    plan?.ratePlanId === p.ratePlanId
                      ? 'border-pri bg-pri-soft/60'
                      : 'border-border hover:bg-surface-2/60',
                  )}
                >
                  <input
                    type="radio"
                    name="walk-in-plan"
                    className="size-4 accent-[var(--pri)]"
                    checked={plan?.ratePlanId === p.ratePlanId}
                    onChange={() => setPlanId(p.ratePlanId)}
                  />
                  <span className="flex min-w-0 grow flex-col">
                    <span className="font-medium">{p.name}</span>
                    <span className="text-sm text-text-2">
                      {p.derivedLabel ??
                        (p.mealPlan === 'room_only' ? 'Room only' : 'Breakfast included')}
                    </span>
                  </span>
                  {/* What the guest hears: the all-in price, whatever the plan's basis (0032). */}
                  <span className="num flex flex-col items-end text-sm">
                    {naira(p.perNightIncl)}
                    <span className="text-xs text-text-3">a night incl. taxes</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {broken ? (
            <div className="flex flex-col gap-2 rounded-sm border border-am-dot/40 bg-am-bg p-3">
              <p className="text-sm text-am">{broken.message}</p>
              <Field
                label={restrictionLabel(broken.kind)}
                value={restrictionReason}
                maxLength={300}
                required
                hint="Required. Recorded with your name."
                error={submitted ? reasonProblem : undefined}
                onChange={(event) => setRestrictionReason(event.target.value)}
                className="max-lg:h-11"
              />
            </div>
          ) : null}
          {type && shownQuote && (limits.canDiscount || discount) ? (
            discount ? (
              <div className="border-t border-border pt-3">
                <DiscountPanel
                  discount={discount}
                  onChange={setDiscount}
                  onRemove={() => setDiscount(null)}
                  quote={shownQuote}
                  limits={limits}
                  problems={discountIssues}
                  autoFocus={discountJustOpened}
                />
              </div>
            ) : (
              <div className="flex items-center gap-2 border-t border-border pt-3 text-sm">
                <Button
                  size="sm"
                  variant="ghost"
                  className="max-lg:h-11"
                  onClick={() => {
                    setDiscount(EMPTY_DISCOUNT)
                    setDiscountJustOpened(true)
                  }}
                >
                  Discount or change rate
                </Button>
                <span className="text-text-3">reason required</span>
              </div>
            )
          ) : null}
        </Step>

        <Step
          n={3}
          title="Guest"
          done={Object.keys(problems).length === 0 && Boolean(form.lastName)}
        >
          <Field
            label="Phone · finds returning guests"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            hint={
              match
                ? `Returning guest · ${match.firstName} ${match.lastName}`
                : 'Required for a walk-in: the desk reaches in-house guests by phone. e.g. 0803 412 7790'
            }
            error={
              submitted && !phone.trim() && !match
                ? 'Enter a phone number, so the hotel can reach the guest.'
                : undefined
            }
            onChange={(event) => {
              setPhone(event.target.value)
              setMatch(null)
            }}
          />
          {!match && search.data?.length ? (
            <ul aria-label="Returning guests" className="flex flex-col gap-1">
              {search.data.slice(0, 3).map((guest) => (
                <li key={guest.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setMatch(guest)
                      setForm({
                        ...form,
                        title: guest.title ?? form.title,
                        firstName: guest.firstName,
                        lastName: guest.lastName,
                        nationality: guest.nationality ?? '',
                      })
                    }}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-border px-3 py-1.5 text-left text-sm hover:bg-surface-2/60"
                  >
                    <span className="font-medium">
                      {guest.firstName} {guest.lastName}
                      {guest.blacklistReason ? (
                        <span className="ml-2 text-xs font-semibold text-ro">Blacklisted</span>
                      ) : null}
                    </span>
                    <span className="num text-text-3">
                      {guest.maskedPhone ?? guest.maskedEmail}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {match && returning.data?.stays.length ? (
            <ul
              role="status"
              className="flex flex-col gap-1 rounded-sm bg-am-bg px-3 py-2 text-sm text-am"
            >
              {returning.data.stays.map((stay) => (
                <li key={stay.reservationNumber}>{alreadyBookedWords(match.firstName, stay)}</li>
              ))}
            </ul>
          ) : null}
          {match?.blacklistReason ? (
            <BlacklistBanner reason={match.blacklistReason} blockedAt={blockedAt} />
          ) : !match && digits.length >= 7 && search.data && !search.data.length ? (
            <p className="flex items-center gap-1.5 text-sm text-text-3">
              <Search className="size-3.5" aria-hidden="true" /> No returning guest with that
              number.
            </p>
          ) : null}
        </Step>
      </div>

      <Card className="flex flex-col gap-4 p-4">
        <h2 className="font-semibold">Registration</h2>
        <FinishLaterToggle idPrefix="walk-in" checked={finishLater} onChange={setFinishLater} />
        <RegistrationFields
          idPrefix="walk-in"
          form={form}
          onChange={setForm}
          rules={ruleLists}
          showErrors={submitted}
          passport={passport}
        />
        <h3 className="font-medium">ID photo</h3>
        <IdPhoto
          idPrefix="walk-in-id"
          value={photo}
          onChange={setPhoto}
          required={photoRequired}
          canSkip={me.can('guest.id_skip')}
          error={submitted ? photoProblem : undefined}
          onFile={
            reusable && returning.data?.previous
              ? {
                  documentId: reusable.id,
                  line: onFileLine(returning.data.previous, hotel.timeZone) ?? '',
                }
              : undefined
          }
        />
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <h2 className="flex items-center gap-2">
          <kbd className="grid size-6 place-items-center rounded-[6px] border border-border bg-surface-2 text-sm">
            4
          </kbd>
          <span className="font-semibold">Payment</span>
        </h2>
        {!payOptions.data ? (
          <span className="h-16 animate-pulse rounded-sm bg-surface-2" />
        ) : !payOptions.data.shift ? (
          <p className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
            Open a shift to take payments.
          </p>
        ) : (
          <PaymentLines
            options={payOptions.data}
            balance={quote.data?.totals.total ?? '0.00'}
            lines={payLines}
            onChange={setPayLines}
            problems={payProblems}
          />
        )}
        {total && !dec(notCovered).isZero() ? (
          <div className="flex flex-col gap-1.5 rounded-sm bg-am-bg px-3 py-2 text-sm">
            <p className={cn('num font-semibold', payLaterOk ? 'text-em' : 'text-am')}>
              {payLaterOk
                ? `Pay later approved${payLater?.approverName ? ` by ${payLater.approverName}` : ''} · ${naira(notCovered)}`
                : `${naira(notCovered)} not covered yet`}
            </p>
            {typedTransfer ? (
              <p className="text-text-2">
                A transfer typed here isn't confirmed. Use Paystack, or ask for Pay later.
              </p>
            ) : null}
            {wait.waiting ? (
              <p role="status" className="text-bl">
                Waiting for {wait.waiting.approverName.split(' ')[0]}…
              </p>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-4 p-4 max-sm:bottom-[env(safe-area-inset-bottom)]">
        {leaving ? (
          <div className="flex w-full flex-wrap items-center gap-2" role="alert">
            <p className="grow font-medium">Discard this walk-in? What you typed is lost.</p>
            <Button ref={keepGoing} onClick={() => setLeaving(undefined)}>
              Keep going
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setLeaving(undefined)
                leaving.go()
              }}
            >
              Discard walk-in
            </Button>
          </div>
        ) : null}
        <dl className="num flex flex-wrap gap-x-6 gap-y-2">
          {quote.data ? (
            <>
              {/* All-in plans (the default, decision 0032) lead with the total and show the
                  taxes inside it; plans priced before taxes add them up to the total. */}
              {quote.data.terms.pricesIncludeTaxes ? (
                <div className="flex flex-col">
                  <dt className="text-xs font-semibold text-text-3 uppercase">Total</dt>
                  <dd className="text-lg font-semibold">{naira(quote.data.totals.total)}</dd>
                </div>
              ) : null}
              <div className="flex flex-col">
                <dt className="text-xs font-semibold text-text-3 uppercase">
                  {quote.data.terms.pricesIncludeTaxes ? 'Includes room' : 'Room'}
                </dt>
                <dd>{naira(quote.data.totals.net)}</dd>
              </div>
              {quote.data.totals.lines.map((l) => (
                <div key={l.key} className="flex flex-col">
                  <dt className="text-xs font-semibold text-text-3 uppercase">
                    {l.name} {l.ratePercent}%
                  </dt>
                  <dd>{naira(l.amount)}</dd>
                </div>
              ))}
              {quote.data.totals.rounding !== '0.00' ? (
                <div className="flex flex-col">
                  <dt className="text-xs font-semibold text-text-3 uppercase">Rounding</dt>
                  <dd>{naira(quote.data.totals.rounding)}</dd>
                </div>
              ) : null}
              {quote.data.terms.pricesIncludeTaxes ? null : (
                <div className="flex flex-col">
                  <dt className="text-xs font-semibold text-text-3 uppercase">Total</dt>
                  <dd className="text-lg font-semibold">{naira(quote.data.totals.total)}</dd>
                </div>
              )}
              {quote.data.fx ? (
                <div className="self-end text-sm text-text-2">{quote.data.fx.text}</div>
              ) : null}
            </>
          ) : (
            <div className="text-text-2">
              {/* A failed quote ends the wait with what went wrong (P2-3). */}
              {quote.isError ? (
                <span role="alert" className="text-ro">
                  {problemMessage(quote.error) || "Couldn't price this stay. Check the details."}
                </span>
              ) : typeId ? (
                'Pricing…'
              ) : (
                'Pick a room type to see the total.'
              )}
            </div>
          )}
        </dl>
        {/* ml-auto keeps Check in on the right however long the message beside it (L-2). */}
        <div className="ml-auto flex flex-col items-end gap-2 max-sm:w-full max-sm:items-stretch">
          <span className="inline-flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
            <Checkbox
              id="walk-in-print"
              checked={print}
              onChange={(event) => {
                setPrint(event.target.checked)
                rememberPrint(event.target.checked)
              }}
            />
            <label htmlFor="walk-in-print">Print registration card</label>
          </span>
          <Button
            variant="primary"
            size="lg"
            className="max-lg:h-12"
            loading={saving}
            disabled={!room || !quote.data}
            onClick={() => void checkIn()}
            aria-keyshortcuts="Meta+Enter"
          >
            <LogIn className="size-4" aria-hidden="true" />
            {overLimit && approval?.status !== 'approved'
              ? `Ask for approval · ${quote.data?.discount?.percent ?? ''}%`
              : room && needsPayLater
                ? 'Ask for Pay later'
                : room && payLaterOk && !dec(notCovered).isZero()
                  ? `Check in to ${room.number} · Pay later approved`
                  : room && paystackLine && payOptions.data?.shift
                    ? paystackLine.tender === 'card'
                      ? 'Check in and show QR'
                      : 'Check in and show account'
                    : room
                      ? `Check in to ${room.number}${
                          !payOptions.data?.shift
                            ? ''
                            : ` · ${takeLabel(
                                payLines,
                                linesFigures(payLines, payOptions.data, total ?? '0.00'),
                              )
                                .replace(/^Take /, 'take ')
                                .replace(/ by [\w$£€ ]+$/, '')}`
                        }`
                      : 'Check in'}
            <kbd className="ml-1 hidden rounded-[4px] bg-white/20 px-1.5 text-xs lg:inline">⌘↵</kbd>
          </Button>
          {failure || (submitted && missing[0]) ? (
            <p
              role="alert"
              className="flex max-w-md items-start gap-1.5 text-right text-sm text-ro max-sm:text-left"
            >
              <AlertTriangle className="size-4" aria-hidden="true" />
              {failure ?? footerWords(missing)}
            </p>
          ) : null}
          {approval?.status === 'approved' ? (
            <p className="flex items-center gap-1.5 text-sm text-em">
              <Check className="size-4" aria-hidden="true" /> Approved by {approval.approver?.name}
            </p>
          ) : approval?.status === 'pending' ? (
            <p className="text-sm text-bl">
              Asked {approval.approver?.name ?? 'a manager'}. Check in when they approve.
            </p>
          ) : null}
        </div>
      </Card>

      {askingPayLater && booking() ? (
        <PayLaterDialog
          amount={notCovered}
          own={me.can('stay.pay_later')}
          ownLabel={`Pay later and check in to ${room?.number ?? ''}`}
          takenNow={takesPayment ? toAmount(brought) : undefined}
          timeZone={hotel.timeZone}
          actionFor={(reason) => ({
            kind: 'pay_later',
            payLater: {
              when: 'walk_in',
              booking: booking() as CreateReservationInput,
              ...(takesPayment && !paystackLine
                ? { payment: { lines: paymentInput(payLines) } }
                : {}),
              ...(takesPayment && paystackLine
                ? { paystack: { applied: clean(paystackLine.amount) } }
                : {}),
              reason,
            },
          })}
          onGiven={(given) => {
            setAskingPayLater(false)
            // A manager's yes waits for Check in; your own Pay later checks in now (P1-5).
            if (given.approvalId) setPayLater(given)
            else void checkIn(given)
          }}
          onSent={(view, reason) => {
            setAskingPayLater(false)
            wait.hold(view, reason)
          }}
          onClose={() => setAskingPayLater(false)}
        />
      ) : null}
      {prompt && booking() ? (
        <ApprovalPrompt
          action={{
            kind: 'stay_discount',
            booking: booking() as CreateReservationInput,
            stayIndex: 0,
          }}
          timeZone={hotel.timeZone}
          approveLabel={`Approve ${quote.data?.discount?.percent ?? ''}% and check in`}
          onClose={() => setPrompt(false)}
          onApproved={(view) => {
            setApproval(view)
            setPrompt(false)
            setTimeout(() => void checkIn(), 0)
          }}
          onSent={(view) => {
            setApproval(view)
            setPrompt(false)
            toast.success(`Sent to ${view.approver?.name ?? 'the manager'}`)
          }}
        />
      ) : null}
    </div>
  )
}

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number
  title: string
  done: boolean
  children: ReactNode
}) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <kbd className="grid size-6 place-items-center rounded-[6px] border border-border bg-surface-2 text-sm">
            {n}
          </kbd>
          <span className="font-semibold">{title}</span>
        </span>
        {done ? <StatusBadge tone="emerald">Done</StatusBadge> : null}
      </h2>
      {children}
    </Card>
  )
}

function RoomPicker({
  rooms,
  value,
  onPick,
}: {
  rooms: RoomOption[]
  value: string | undefined
  onPick: (id: string) => void
}) {
  return (
    <ul aria-label="Rooms" className="grid max-h-60 grid-cols-2 gap-1.5 overflow-y-auto">
      {rooms.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            aria-pressed={value === r.id}
            onClick={() => onPick(r.id)}
            className={cn(
              'flex min-h-11 w-full items-center justify-between rounded-md border px-2.5 text-sm',
              value === r.id ? 'border-pri bg-pri-soft/60' : 'border-border',
            )}
          >
            <span className="num font-semibold">{r.number}</span>
            {/* P2-10: an open fault is named; such rooms come last. */}
            <span className={r.fault ? 'truncate text-am' : 'text-text-2'}>
              {r.fault
                ? `${STATUS_WORD[r.status]} · Open fault · ${faultWords(r.fault)}`
                : STATUS_WORD[r.status]}
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Lines() {
  return (
    <div role="status" aria-label="Loading room types" className="flex flex-col gap-1.5">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="h-14 animate-pulse rounded-md bg-surface-2" />
      ))}
    </div>
  )
}

// P2-1: the departure as typed. A date input passes part-dates while digits go in, so the field
// keeps what's typed and only a complete date moves the stay; a wrong one says why on leaving.
function DepartureField({
  arrival,
  departure,
  onDeparture,
}: {
  arrival: string
  departure: string
  onDeparture: (date: string) => void
}) {
  const [typed, setTyped] = useState(departure)
  const [problem, setProblem] = useState<string>()
  useEffect(() => setTyped(departure), [departure])
  const max = addDays(arrival, 30)
  const read = (value: string, left: boolean) => {
    const result = typedDeparture(value, arrival, max, left)
    if (result.kind === 'date') {
      setProblem(undefined)
      onDeparture(result.date)
    } else if (result.kind === 'problem') setProblem(result.message)
    else setProblem(undefined)
  }
  return (
    <Field
      label="Departure"
      type="date"
      value={typed}
      min={addDays(arrival, 1)}
      max={max}
      error={problem}
      onChange={(event) => {
        setTyped(event.target.value)
        read(event.target.value, false)
      }}
      onBlur={(event) => read(event.target.value, true)}
    />
  )
}
