import type { Lesson } from '../types'
import { coreLessons } from './concurrencyCore'
import { threadLessons } from './concurrencyBasics'
import { memoryLessons } from './concurrencyMemory'

export const concurrencyLessons: Lesson[] = [...coreLessons, ...threadLessons, ...memoryLessons]
