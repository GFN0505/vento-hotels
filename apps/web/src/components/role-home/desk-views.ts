// Front desk and those who run a hotel: rooms ready for the arrivals, departures with a balance,
// and the GM's supporting tiles (open bills, staff on duty, requisitions waiting).
import type { HomeWork } from '@vento/shared'
import { plural } from '../home/figures-model'
import { approvalsNeed, type Need, type RoleTile, type RoleView, view } from './model-kit'
import { onDutyTile } from './people-views'
import { billsTile, pastClosingNeed } from './pos-views'

function readyTile(desk: NonNullable<HomeWork['desk']>): RoleTile {
  const short = desk.roomsReady < desk.arrivalsToCome
  return {
    key: 'ready',
    icon: 'ready',
    label: 'Rooms ready for arrivals',
    value: `${desk.roomsReady} of ${desk.arrivalsToCome}`,
    context:
      desk.arrivalsToCome === 0
        ? 'Every arrival is in'
        : short
          ? `${desk.arrivalsToCome - desk.roomsReady} still to get ready`
          : 'Every arrival has a ready room',
    tone: short ? 'amber' : 'emerald',
    to: '/front-desk',
    search: { tab: 'arrivals' },
  }
}

function deskNeeds(desk: NonNullable<HomeWork['desk']>): Need[] {
  const needs: Need[] = []
  if (desk.unassigned > 0) {
    needs.push({
      key: 'unassigned',
      tone: 'amber',
      title: `${plural(desk.unassigned, 'arrival')} without a room`,
      detail: 'Assign rooms before the guests arrive.',
      to: '/front-desk',
      search: { tab: 'arrivals' },
    })
  }
  if (desk.notCovered > 0) {
    needs.push({
      key: 'not-covered',
      tone: 'amber',
      title: `${plural(desk.notCovered, 'arrival')} not paid for yet`,
      detail: 'Deposit or payment not received. Take it at check-in.',
      to: '/front-desk',
      search: { tab: 'arrivals' },
    })
  }
  if (desk.idToCapture > 0) {
    needs.push({
      key: 'id',
      tone: 'amber',
      title: `${plural(desk.idToCapture, 'ID photo')} still to capture`,
      detail: 'Checked in today without the lead guest’s ID.',
      to: '/front-desk',
      search: { tab: 'arrivals' },
    })
  }
  if (desk.departuresWithBalance > 0) {
    needs.push({
      key: 'balance',
      tone: 'amber',
      title: `${plural(desk.departuresWithBalance, 'departure')} with a balance`,
      detail: 'Settle the folio before the guest leaves.',
      to: '/front-desk',
      search: { tab: 'departures' },
    })
  }
  if (desk.pastCheckOut > 0) {
    needs.push({
      key: 'past',
      tone: 'blue',
      title: `${plural(desk.pastCheckOut, 'guest')} past check-out time`,
      detail: 'Check them out or charge a late check-out.',
      to: '/front-desk',
      search: { tab: 'departures' },
    })
  }
  return needs
}

function balanceTile(desk: NonNullable<HomeWork['desk']>): RoleTile {
  const n = desk.departuresWithBalance
  return {
    key: 'balance',
    icon: 'balance',
    label: 'Departures with a balance',
    value: String(n),
    context: n === 0 ? `Every departure settled so far` : `of ${desk.departuresDue} still due out`,
    tone: n > 0 ? 'amber' : 'emerald',
    to: '/front-desk',
    search: { tab: 'departures' },
  }
}

export function deskView(work: HomeWork): RoleView {
  const desk = work.desk
  if (!desk) return view({ needs: approvalsNeed(work.approvals) })
  return view({ tiles: [readyTile(desk), balanceTile(desk)], needs: deskNeeds(desk) })
}

export function hotelLeadView(work: HomeWork): RoleView {
  const tiles: RoleTile[] = []
  const needs: Need[] = []
  if (work.desk) {
    tiles.push(readyTile(work.desk))
    needs.push(...deskNeeds(work.desk).filter((n) => n.key === 'unassigned' || n.key === 'balance'))
  }
  if (work.pos) {
    tiles.push(billsTile(work.pos))
    if (work.pos.pastClosing > 0) needs.push(pastClosingNeed(work.pos.pastClosing))
  }
  const attendance = work.people?.attendance
  if (attendance) tiles.push(onDutyTile(attendance))
  const requisitions = work.stores?.requisitions
  if (requisitions) {
    tiles.push({
      key: 'requisitions',
      icon: 'requisitions',
      label: 'Requisitions waiting',
      value: String(requisitions.toApprove),
      context:
        requisitions.toApprove === 0
          ? `Nothing to approve · ${requisitions.toIssue} to issue`
          : `To approve · ${requisitions.toIssue} to issue`,
      tone: requisitions.toApprove > 0 ? 'amber' : 'slate',
      to: '/stores/requisitions',
    })
  }
  return view({ tiles, needs })
}
