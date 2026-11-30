import type { GameEvent } from '../core/events'

export type MomentId =
  | 'windfall'
  | 'flash-fry'
  | 'first-bloom'
  | 'ghost-story'
  | 'drained'
  | 'new-pond'
  | 'gone-fishing'
  | 'wildfire'
  | 'firefighter'
  | 'homewrecker'
  | 'they-rebuild'
  | 'respects-paid'
  | 'village-grows'
  | 'close-call'
  | 'fed'

export type Moment = { id: MomentId; title: string; hint: string; note: string }

export const MOMENT_CHAPTERS: readonly { title: string; moments: readonly Moment[] }[] = [
  {
    title: 'Land & water',
    moments: [
      {
        id: 'first-bloom', title: 'First Bloom',
        hint: 'Bare earth perks up after a shower.',
        note: 'A shower left a patch of wildflowers behind.',
      },
      {
        id: 'new-pond', title: 'Watering Hole',
        hint: "A hollow in the ground won't stay dry forever.",
        note: 'A crater filled with water and became a pond.',
      },
      {
        id: 'windfall', title: 'Windfall',
        hint: "Ripe fruit doesn't hold on so well in a gust.",
        note: 'A gust shook fruit loose from a tree.',
      },
      {
        id: 'gone-fishing', title: 'Gone Fishing',
        hint: 'A pond with fish is worth lingering by.',
        note: 'A villager cast a line and came back with a fish.',
      },
      {
        id: 'drained', title: 'Drained',
        hint: 'What happens when something heavy hits standing water?',
        note: 'A Meteor emptied a pond in a puff of steam.',
      },
    ],
  },
  {
    title: 'Fire & shelter',
    moments: [
      {
        id: 'flash-fry', title: 'Flash Fry',
        hint: 'The campfire likes sparks and strong breezes.',
        note: 'The campfire roared a little higher.',
      },
      {
        id: 'wildfire', title: 'Wildfire',
        hint: 'A lone flame needs a neighbor. Embers can travel on the wind.',
        note: 'Fire jumped to a new spot.',
      },
      {
        id: 'firefighter', title: 'Firefighter',
        hint: 'A burning tree or roof could use a change in the weather.',
        note: 'Rain put out the flames.',
      },
      {
        id: 'homewrecker', title: 'Homewrecker',
        hint: 'How much can a clay roof take?',
        note: 'A villager lost their home.',
      },
      {
        id: 'they-rebuild', title: 'They Rebuild',
        hint: 'After a home is lost, give the village time.',
        note: 'The villagers replaced a lost home.',
      },
    ],
  },
  {
    title: 'Village life',
    moments: [
      {
        id: 'fed', title: 'Fed',
        hint: "A hungry villager won't pass up ripe fruit.",
        note: 'A villager stopped what they were doing for a bite of fruit.',
      },
      {
        id: 'village-grows', title: 'The Village Grows',
        hint: 'With every bed taken, an empty patch could use a nudge.',
        note: 'The village marked out a spot for a new home.',
      },
      {
        id: 'close-call', title: 'Close Call',
        hint: 'Give them a reason to run and room to get away.',
        note: 'They ran. It landed. They lived.',
      },
      {
        id: 'respects-paid', title: 'Respects Paid',
        hint: 'A fresh grave seldom stays lonely.',
        note: 'A villager stopped at a grave to remember someone.',
      },
      {
        id: 'ghost-story', title: 'Ghost Story',
        hint: "A sharp shock might bring out a villager's other side.",
        note: 'A ghost waved goodbye, then the villager got back up.',
      },
    ],
  },
]

export const MOMENTS: readonly Moment[] = MOMENT_CHAPTERS.flatMap(chapter => chapter.moments)

const STORAGE_KEY = 'clayisland.moments'
const MOMENT_IDS = new Set<string>(MOMENTS.map(moment => moment.id))
const CRATER_MATCH_RADIUS = 2.5

export interface JournalStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export class Journal {
  private readonly unlockedSet = new Set<MomentId>()
  private readonly craters: { x: number; z: number }[] = []

  constructor(private readonly storage: JournalStorage | null = null) {
    this.load()
  }

  get unlocked(): ReadonlySet<MomentId> { return this.unlockedSet }
  has(id: MomentId): boolean { return this.unlockedSet.has(id) }
  count(): number { return this.unlockedSet.size }

  observe(event: GameEvent): Moment | null {
    const id = this.match(event)
    if (!id || this.unlockedSet.has(id)) return null
    this.unlockedSet.add(id)
    this.save()
    return MOMENTS.find(moment => moment.id === id) ?? null
  }

  reset(): void {
    this.unlockedSet.clear()
    this.craters.length = 0
    this.save()
  }

  private match(event: GameEvent): MomentId | null {
    switch (event.type) {
      case 'fruit:windfall': return 'windfall'
      case 'campfire:flared': return 'flash-fry'
      case 'flower:bloomed': return 'first-bloom'
      case 'villager:fished': return 'gone-fishing'
      case 'hut:rebuilt': return 'they-rebuild'
      case 'villager:mourned': return 'respects-paid'
      case 'village:grew': return 'village-grows'
      case 'villager:escaped': return 'close-call'
      case 'villager:ate': return 'fed'
      case 'burnt': return event.kind === 'hut' ? 'homewrecker' : null
      case 'villager:ghost-appeared': return 'ghost-story'
      // `bySpread` is the lesson: fire jumps from tree to tree on its own.
      // The old `burning >= 5` was a body count, and taught nothing.
      case 'fire:ignited': return event.bySpread ? 'wildfire' : null
      case 'fire:doused': return event.byRain && event.kind !== 'campfire' ? 'firefighter' : null
      case 'pond:emptied': return 'drained'
      case 'crater:created':
        this.craters.push({ x: event.x, z: event.z })
        return null
      case 'pond:created':
        return this.craters.some(crater => (
          Math.hypot(crater.x - event.x, crater.z - event.z) <= CRATER_MATCH_RADIUS
        )) ? 'new-pond' : null
      default: return null
    }
  }

  private load(): void {
    if (!this.storage) return
    try {
      const raw = this.storage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return
      for (const id of parsed) {
        if (typeof id === 'string' && MOMENT_IDS.has(id)) this.unlockedSet.add(id as MomentId)
      }
    } catch {
      // Corrupt or inaccessible storage yields an empty journal, not a broken game.
    }
  }

  private save(): void {
    if (!this.storage) return
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify([...this.unlockedSet]))
    } catch {
      // The game stays playable in private browsing or when storage is full.
    }
  }
}
