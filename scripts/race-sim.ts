// Avenue Rush difficulty check: scripted players (src/lib/games/race-sim.ts) race each level on fixed
// seeds, cycling the five cities, and the average finishing place is printed. The good player is the bar:
// about 1st on Easy, 2nd to 3rd on Normal, 3rd to 5th on Hard.
//   bun scripts/race-sim.ts [races per level]
import { CITIES, LEVELS } from '@/lib/games/race'
import { AVERAGE, BEST, GOOD, simulate, type Driver } from '@/lib/games/race-sim'

const n = Number(process.argv[2]) || 20
const drivers: [string, Driver][] = [
  ['good player', GOOD],
  ['near-perfect', BEST],
  ['average', AVERAGE],
]
for (const [who, driver] of drivers) {
  console.log(`\n${who}`)
  for (const level of LEVELS) {
    const places: number[] = []
    for (let i = 0; i < n; i++)
      places.push(simulate(level, CITIES[i % CITIES.length], 1000 + i, driver).place)
    const avg = places.reduce((a, b) => a + b, 0) / n
    const wins = places.filter(p => p === 1).length
    console.log(
      `  ${level.padEnd(7)} average ${avg.toFixed(2)}  wins ${wins}/${n}  places ${places.join(' ')}`
    )
  }
}
