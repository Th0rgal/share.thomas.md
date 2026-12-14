import { lapPace } from './poolPace'
import { useMemo, useState } from 'react'
import { MUSCLE_GROUPS_V5, evaluateFiberRecruitment, type Swm5Sample, type Swm5Stream } from './sessionV5'
import { spotlightStoreV5, useSpotlightV5 } from './spotlightStore'
import { clipSummary, wallOffset } from './replayAnalysis'

interface Props {
  stream: Swm5Stream
  sample: Swm5Sample | null
  split: number | null
  wallAssist: boolean
  onWallChange: (enabled: boolean) => void
}

export default function ReplayInsights({ stream, sample, split, wallAssist, onWallChange }: Props) {
  const [expanded, setExpanded] = useState(false)
  const { locked } = useSpotlightV5()
  const id = locked && locked !== 'heart' ? locked : 'biceps'
  const index = MUSCLE_GROUPS_V5.findIndex(group => group.id === id)
  const group = MUSCLE_GROUPS_V5[index]
  const { left, right, work } = useMemo(() => clipSummary(stream, id), [stream, id])
  const live = sample?.present ? evaluateFiberRecruitment(group,
    sample.muscles20[index * 2], sample.muscles20[index * 2 + 1], sample.phase) : null
  const { per100 } = lapPace(split)
  return (
    <section className="leon-insights" aria-label="Estimated swim metrics">
      <label className="leon-focus">View
        <select value={locked ?? ''} onChange={event => {
          const target = MUSCLE_GROUPS_V5.find(group => group.id === event.target.value)
          if (target) spotlightStoreV5.toggleLock(target.id)
          else spotlightStoreV5.clearAll()
        }}>
          <option value="">Full body</option>
          {locked === 'heart' && <option value="heart">Heart</option>}
          {MUSCLE_GROUPS_V5.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
        </select>
      </label>
      <div className="leon-activation">
        {group.shortLabel} · mean activation
        <strong><small>L</small> {left.toFixed(1)}% <small>R</small> {right.toFixed(1)}%</strong>
      </div>
      <div>
        {split ? 'Lap pace' : 'Est. pace'}
        <strong>{Math.floor(per100 / 60)}:{String(per100 % 60).padStart(2, '0')} <small>/100 m</small></strong>
      </div>
      <div>
        Est. work
        <strong>{work.toFixed(1)} <small>kJ</small></strong>
      </div>
      <button type="button" className="leon-more" aria-expanded={expanded} aria-controls="replay-breakdown"
        onClick={() => setExpanded(value => !value)}>Details</button>
      <div id="replay-breakdown" className="leon-breakdown" hidden={!expanded}>
        <div>
          {group.shortLabel} · live fiber recruitment
          <div className="leon-fibers">
            {[live?.recruitedI, live?.recruitedIIa, live?.recruitedIIx].map((value, i) =>
              <label key={i}>{['I', 'IIa', 'IIx'][i]} <meter min={0} max={1} value={value ?? 0} />
                {value == null ? '—' : Math.round(100 * value) + '%'}</label>)}
          </div>
        </div>
        <div className="leon-wall">
          <label><input type="checkbox" checked={wallAssist} onChange={e => onWallChange(e.target.checked)} /> Wall constraint</label>
          <span>{wallAssist ? 'Joint offset +' + (sample?.present ? wallOffset(sample.points3d) * 100 : 0).toFixed(1) + ' cm' : 'Unconstrained joints'} · Foot contact is estimated.</span>
        </div>
        <p>Mean activation and mechanical work cover all 43 clips, including inferred motion.
          Work uses an 18 m pace adjustment. Fiber mix uses population averages.</p>
      </div>
    </section>
  )
}
