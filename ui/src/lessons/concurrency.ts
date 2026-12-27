import type { Lesson } from '../types'
import catalog from '../../../catalog.json'
import { coreLessons } from './concurrencyCore'
import { threadLessons } from './concurrencyBasics'
import { memoryLessons } from './concurrencyMemory'
import { signalLessons } from './concurrencySignals'
import { progressLessons } from './concurrencyProgress'

const order = [...catalog.pool, ...catalog.concurrency]
export const concurrencyLessons: Lesson[] = [
  ...coreLessons, ...threadLessons, ...memoryLessons, ...signalLessons, ...progressLessons,
].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
