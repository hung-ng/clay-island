export type AppFlowState =
  | { phase: 'prologue'; mode: 'intro' | 'replay'; generation: number }
  | { phase: 'gameplay'; generation: number }
  | {
      phase: 'replay-transition'
      destination: 'prologue' | 'gameplay'
      generation: number
    }

export type AppFlowEvent =
  | { type: 'finishPrologue' }
  | { type: 'requestReplay' }
  | { type: 'coverReady' }

export function initialAppFlow(): AppFlowState {
  return { phase: 'prologue', mode: 'intro', generation: 0 }
}

export function simulatesGameplay(state: AppFlowState): boolean {
  return state.phase === 'gameplay'
}

export function canArmPower(state: AppFlowState, modalOpen: boolean): boolean {
  return simulatesGameplay(state) && !modalOpen
}

export function transitionAppFlow(state: AppFlowState, event: AppFlowEvent): AppFlowState {
  const generation = state.generation + 1

  if (state.phase === 'gameplay' && event.type === 'requestReplay') {
    return { phase: 'replay-transition', destination: 'prologue', generation }
  }
  if (state.phase === 'replay-transition' && event.type === 'coverReady') {
    return state.destination === 'prologue'
      ? { phase: 'prologue', mode: 'replay', generation }
      : { phase: 'gameplay', generation }
  }
  if (state.phase === 'prologue' && event.type === 'finishPrologue') {
    return state.mode === 'replay'
      ? { phase: 'replay-transition', destination: 'gameplay', generation }
      : { phase: 'gameplay', generation }
  }

  return state
}
