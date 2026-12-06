import type { Place } from './types'

export interface Example {
  title: string
  note: string
  origin: Place
  destination: Place
  loadLbs: number
}

export const EXAMPLES: Example[] = [
  {
    title: 'Dallas → Memphis',
    note: 'I-30 / I-40 freight corridor',
    origin: { label: 'Dallas, Texas, United States', lat: 32.7763, lon: -96.7969 },
    destination: { label: 'Memphis, Tennessee, United States', lat: 35.149, lon: -90.0516 },
    loadLbs: 42_000,
  },
  {
    title: 'Denver → Salt Lake City',
    note: 'Mountain passes, winter weather',
    origin: { label: 'Denver, Colorado, United States', lat: 39.7392, lon: -104.9903 },
    destination: { label: 'Salt Lake City, Utah, United States', lat: 40.7608, lon: -111.891 },
    loadLbs: 36_000,
  },
  {
    title: 'Chicago → Minneapolis',
    note: 'Upper Midwest lake-effect zone',
    origin: { label: 'Chicago, Illinois, United States', lat: 41.8781, lon: -87.6298 },
    destination: { label: 'Minneapolis, Minnesota, United States', lat: 44.9778, lon: -93.265 },
    loadLbs: 28_000,
  },
]
