import { useMemo } from 'react'
import { MUSCLE_GROUPS_V5, evaluateFiberRecruitment, type Swm5Sample, type Swm5Stream } from './sessionV5'
import { spotlightStoreV5, useSpotlightV5 } from './spotlightStore'
import { clipSummary, wallOffset } from './replayAnalysis'

interface Props {
  stream: Swm5Stream
  sample: Swm5Sample | null
  wallAssist: boolean
  onWallChange: (enabled: boolean) => void
}

export default function ReplayInsights({ stream, sample, wallAssist, onWallChange }: Props) {
  const { locked } = useSpotlightV5()
  const id = locked && locked !== 'heart' ? locked : 'biceps'
  const index = MUSCLE_GROUPS_V5.findIndex(group => group.id === id)
  const group = MUSCLE_GROUPS_V5[index]
  const { left, right, work } = useMemo(() => clipSummary(stream, id), [stream, id])
  const live = sample?.present ? evaluateFiberRecruitment(group,
    sample.muscles20[index * 2], sample.muscles20[index * 2 + 1], sample.phase) : null
  return (
    <section className="leon-insights" aria-label="Modeled motion and work">
      <div>
        <label>Muscle focus{' '}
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
        <p>{group.shortLabel} · estimated recruitment now</p>
        <div className="leon-fibers">
          {[live?.recruitedI, live?.recruitedIIa, live?.recruitedIIx].map((value, i) =>
            <label key={i}>{['I', 'IIa', 'IIx'][i]} <meter min={0} max={1} value={value ?? 0} />
              {value == null ? '—' : Math.round(100 * value) + '%'}</label>)}
        </div>
      </div>
      <div>
        <span>{group.shortLabel} · mean activation</span>
        <strong>L {left.toFixed(1)}%　R {right.toFixed(1)}%</strong>
        <p>Estimated across {stream.header.nFrames.toLocaleString('en-US')} frames. Fiber mix uses population averages.</p>
      </div>
      <div>
        <span>Mechanical work · 43 clips</span>
        <strong>{work.toFixed(1)} kJ</strong>
        <p>Modeled power summed at 15 Hz. Includes inferred motion within clips.</p>
      </div>
      <div className="leon-wall">
        <label><input type="checkbox" checked={wallAssist} onChange={e => onWallChange(e.target.checked)} /> Wall constraint</label>
        <span>{wallAssist ? '3D joint offset +' + (sample?.present ? wallOffset(sample.points3d) * 100 : 0).toFixed(1) + ' cm' : 'Raw 3D joints'} · Video overlay stays raw. Foot contact is uncertain.</span>
      </div>
    </section>
  )
}
