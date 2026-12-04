import type {
  CurrentRound,
  Fortune,
  FortuneCreated,
  FortuneRequest,
  GhostStats,
  Health,
  Ledger,
  PickRequest,
  PickResponse,
  Round,
} from './api.types'

export async function getHealth(): Promise<Health> {
  throw new Error('not implemented')
}

export async function getCurrentRound(): Promise<CurrentRound> {
  throw new Error('not implemented')
}

export async function getRound(_id: string): Promise<Round> {
  throw new Error('not implemented')
}

export async function pickRound(
  _id: string,
  _body: PickRequest,
  _paymentHeader?: string,
): Promise<PickResponse> {
  throw new Error('not implemented')
}

export async function createFortune(
  _body?: FortuneRequest,
  _paymentHeader?: string,
): Promise<FortuneCreated> {
  throw new Error('not implemented')
}

export async function getFortune(_id: string): Promise<Fortune> {
  throw new Error('not implemented')
}

export async function getGhostStats(): Promise<GhostStats> {
  throw new Error('not implemented')
}

export async function getLedger(): Promise<Ledger> {
  throw new Error('not implemented')
}
