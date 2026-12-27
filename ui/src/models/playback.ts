type Mark = {atMs:number}

// All time in this clock is monotonic. A delayed render must not change the
// timestamp of a later event or introduce an extra 33 ms per dense burst.
export function playbackClock(events:readonly Mark[],start:number,speed:number,now:number) {
  const origin=events[start].atMs
  const deadline=(i:number)=>now+(events[i].atMs-origin)/speed
  let presented=start
  let lastDraw=now
  return {
    get index(){return presented},
    nextDelay(current:number) {
      if(presented>=events.length-1)return null
      const due=Math.max(deadline(presented+1),lastDraw+1000/30)
      return Math.max(0,Math.ceil(due-current))
    },
    advance(current:number) {
      // Called by the timer for the next event. Coalesce only events due now.
      if(presented<events.length-1)presented++
      while(presented<events.length-1&&deadline(presented+1)<=current)presented++
      lastDraw=current
      return presented
    }
  }
}
