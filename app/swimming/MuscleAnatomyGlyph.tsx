'use client'

import { memo } from 'react'
import type { SpotlightTargetIdV5 } from './sessionV5'

export interface MuscleAnatomyGlyphProps {
  id: SpotlightTargetIdV5
  /** Live Left activation [0..1] (or normalized cardiac beat intensity for 'heart'). */
  actL: number
  /** Live Right activation [0..1]. */
  actR: number
  /** Live thermal CSS color for Left muscle belly. */
  colorL: string
  /** Live thermal CSS color for Right muscle belly. */
  colorR: string
}

/**
 * Clean, medical-editorial anatomical SVG mini-plate (56x68 viewBox) for each of the
 * 10 bilateral skeletal muscle groups + cardiac myocardium.
 * - Body landmarks render in subtle adaptive currentColor hairlines (Obsidian & Alabaster parity).
 * - Left & Right muscle bellies illuminate independently with live contraction intensity.
 */
function MuscleAnatomyGlyphInner({ id, actL, actR, colorL, colorR }: MuscleAnatomyGlyphProps) {
  const opL = (0.34 + 0.64 * Math.max(0, Math.min(1, actL))).toFixed(2)
  const opR = (0.34 + 0.64 * Math.max(0, Math.min(1, actR))).toFixed(2)

  return (
    <div className="swim-v5-mglyph" aria-hidden="true">
      <svg viewBox="0 0 56 68" fill="none" xmlns="http://www.w3.org/2000/svg">
        {id === 'heart' && (
          <>
            {/* Thoracic ribcage & sternum silhouette */}
            <path
              d="M28 8v44M18 14c-5 4-8 12-8 22 0 7 3 13 8 16M38 14c5 4 8 12 8 22 0 7-3 13-8 16"
              stroke="currentColor"
              strokeOpacity="0.24"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
            <path
              d="M15 21c4-2 9-2 13 0 4-2 9-2 13 0M13 28c5-2 10-2 15 0 5-2 10-2 15 0M13 35c5-2 10-2 15 0 5-2 10-2 15 0M15 42c4-1.5 9-1.5 13 0 4-1.5 9-1.5 13 0"
              stroke="currentColor"
              strokeOpacity="0.18"
              strokeWidth="1.05"
              strokeLinecap="round"
            />
            {/* Aortic arch + superior vena cava */}
            <path
              d="M25 22v-5.5a3.5 3.5 0 0 1 7 0V21M22 23v-4"
              stroke="var(--sw-red)"
              strokeOpacity="0.65"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            {/* 4-chamber myocardium tilted left toward apex cordis */}
            <path
              d="M28 22c-4.5-2.5-9.5.5-9.5 5.8 0 6.8 6.5 12.8 12.8 16.7 3.8-4.5 7.7-10.2 7.7-15.8 0-5-4.5-8.2-8.8-6.3L28 22Z"
              fill="var(--sw-red)"
              fillOpacity={opL}
              stroke="var(--sw-red)"
              strokeWidth="1.2"
            />
            {/* Interventricular coronary sulcus */}
            <path
              d="M27.5 24.5c1 5.2 2.2 10.5 3.4 16.5"
              stroke="var(--sw-surface)"
              strokeOpacity="0.55"
              strokeWidth="1"
              strokeLinecap="round"
            />
          </>
        )}

        {id === 'lats' && (
          <>
            {/* Posterior upper torso silhouette (head, shoulders, spine, iliac crest) */}
            <circle cx="28" cy="9" r="4.2" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.15" />
            <path
              d="M11 19c4-3 11-4 17-4s13 1 17 4l-3 15-3 22H17l-3-22-3-15ZM28 15v41"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Broad dorsal V-taper Latissimus dorsi fans (thoracolumbar fascia -> humeral bicipital groove) */}
            <path
              d="M12.5 22.5c3.5 1 6.8 4.2 8.5 7.5l6 19.5c-4.8-2.5-9.5-8.5-11.8-15.8L12.5 22.5Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M43.5 22.5c-3.5 1-6.8 4.2-8.5 7.5l-6 19.5c4.8-2.5 9.5-8.5 11.8-15.8l2.7-11.2Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'pecs' && (
          <>
            {/* Anterior upper chest, clavicles & upper arms silhouette */}
            <circle cx="28" cy="9" r="4.2" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.15" />
            <path
              d="M9 21c4-3.5 11-5 19-5s15 1.5 19 5M14 20l-4 22M42 20l4 22M17 34l2 22h18l2-22M28 17v22"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            {/* Clavicular + sternocostal Pectoralis major fans */}
            <path
              d="M27 18.5c-5 0-9.5 1.2-13.5 3.5l2 8.5c3.2 2.4 7.5 3.2 11.5 2.2V18.5Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M29 18.5c5 0 9.5 1.2 13.5 3.5l-2 8.5c-3.2 2.4-7.5 3.2-11.5 2.2V18.5Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'deltoids' && (
          <>
            {/* Shoulder girdle, clavicles & proximal humeri */}
            <circle cx="28" cy="10" r="4.3" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.15" />
            <path
              d="M15 18.5c4-1.8 8.5-2.5 13-2.5s9 .7 13 2.5M12 22l-3.5 26M44 22l3.5 26M18 28l1.5 26h17L38 28"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            {/* Multipennate 3-head acromial Deltoid caps */}
            <path
              d="M18.5 17.5c-5.2.8-8.8 4.6-9.2 10.5-.2 3.2 1.2 6.2 3.4 8.2 2.5-3.4 4.6-7.6 5.8-12.2v-6.5Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M37.5 17.5c5.2.8 8.8 4.6 9.2 10.5.2 3.2-1.2 6.2-3.4 8.2-2.5-3.4-4.6-7.6-5.8-12.2v-6.5Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'biceps' && (
          <>
            {/* Anterior shoulders, upper arms & flexed forearms */}
            <path
              d="M18 14h20M18 14l-5 24 3 20M38 14l5 24-3 20M21 16v36h14V16"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Fusiform two-head Biceps brachii bellies */}
            <path
              d="M15.8 19.5c-2.6 3.5-3.6 9.5-2.2 15.2.8 2.2 2.5 2.4 3.6.3 1.4-4.8 1.2-11.2-1.4-15.5Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
            />
            <path
              d="M40.2 19.5c2.6 3.5 3.6 9.5 2.2 15.2-.8 2.2-2.5 2.4-3.6.3-1.4-4.8-1.2-11.2 1.4-15.5Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
            />
          </>
        )}

        {id === 'triceps' && (
          <>
            {/* Posterior shoulders, upper arms & olecranon elbows */}
            <path
              d="M18 14h20M17 15l-5 24 2 20M39 15l5 24-2 20M21 16v36h14V16M28 16v36"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Horseshoe 3-head Triceps brachii bellies */}
            <path
              d="M16.5 18.5c-3 3.2-4.4 9.6-3.2 16.5l2.3-3.2 1.9 3.6c1.2-5.6.9-12.2-1-16.9Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M39.5 18.5c3 3.2 4.4 9.6 3.2 16.5l-2.3-3.2-1.9 3.6c-1.2-5.6-.9-12.2 1-16.9Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'core' && (
          <>
            {/* Anterior trunk, costal arch & pelvis */}
            <path
              d="M14 11c4-2 9-3 14-3s10 1 14 3l-2 43c-4 3-8 4-12 4s-8-1-12-4L14 11ZM28 18v35"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Rectus abdominis & External obliques (Left & Right chains) */}
            <path
              d="M16.5 23c2.5-2 6.2-3 10.2-3v31c-4.5-.8-8-4.5-9.5-10.5L16.5 23Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M39.5 23c-2.5-2-6.2-3-10.2-3v31c4.5-.8 8-4.5 9.5-10.5L39.5 23Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            {/* Tendinous intersections */}
            <path
              d="M20 27h16M20 34h16M21 41h14"
              stroke="var(--sw-surface)"
              strokeOpacity="0.5"
              strokeWidth="0.95"
              strokeLinecap="round"
            />
          </>
        )}

        {id === 'glutes' && (
          <>
            {/* Posterior lumbar waist, pelvis & upper thighs */}
            <path
              d="M18 10l-2 13c-2 5-2 12-1 18l1 18M38 10l2 13c2 5 2 12 1 18l-1 18M25 41l-1 18M31 41l1 18M28 10v16"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            {/* Bilateral Gluteus maximus fans */}
            <path
              d="M27 23c-4.5-.5-9 1.5-11 5.8-1.6 4-.6 9.2 3.2 11.5 3.6 1.6 6.5.2 7.8-3.2V23Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M29 23c4.5-.5 9 1.5 11 5.8 1.6 4 .6 9.2-3.2 11.5-3.6 1.6-6.5.2-7.8-3.2V23Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'quads' && (
          <>
            {/* Anterior pelvis, thighs & patellae */}
            <path
              d="M15 11h26M15 11l-1 26 2 22M41 11l1 26-2 22M26 17l-1 42M30 17l1 42"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            {/* 4-head Quadriceps femoris teardrops (Rectus femoris + Vasti) */}
            <path
              d="M16.2 15.5c-2.2 7.5-2.4 17.8-.2 26.5 1.8 3.2 5.8 3.2 7.4-.2 1.6-8.4 1.2-18.8-1.6-26.3h-5.6Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M39.8 15.5c2.2 7.5 2.4 17.8.2 26.5-1.8 3.2-5.8 3.2-7.4-.2-1.6-8.4-1.2-18.8 1.6-26.3h5.6Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'hamstrings' && (
          <>
            {/* Posterior pelvis, thighs & popliteal knees */}
            <path
              d="M16 12c3 4 9 4 12 0 3 4 9 4 12 0M15 13l1 46M41 13l-1 46M26 18l-1 41M30 18l1 41"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
            {/* Divided Biceps femoris & Semitendinosus bellies */}
            <path
              d="M17 17.5c-1.6 7.5-1.4 17.5.4 25.5l2.6-3.5 2.6 3.5c1.5-8 1.4-18-.6-25.5H17Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M39 17.5c1.6 7.5 1.4 17.5-.4 25.5L36 39.5 33.4 43c-1.5-8-1.4-18 .6-25.5H39Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}

        {id === 'calves' && (
          <>
            {/* Posterior knees, lower legs, Achilles tendons & heels */}
            <path
              d="M15 10l2 42-2 7h7l-1-7 2-42M41 10l-2 42 2 7h-7l1-7-2-42"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.15"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Twin-head Gastrocnemius + Soleus tapering into Achilles */}
            <path
              d="M16.2 15c-2.4 5.5-2.2 13.5.8 19.5l1.6 9.5h1.8l1.6-9.5c2.6-6 2.8-14 .4-19.5-2 1.4-4.2 1.4-6.2 0Z"
              fill={colorL}
              fillOpacity={opL}
              stroke={colorL}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
            <path
              d="M39.8 15c2.4 5.5 2.2 13.5-.8 19.5l-1.6 9.5h-1.8l-1.6-9.5c-2.6-6-2.8-14-.4-19.5 2 1.4 4.2 1.4 6.2 0Z"
              fill={colorR}
              fillOpacity={opR}
              stroke={colorR}
              strokeWidth="1.05"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>
    </div>
  )
}

const MuscleAnatomyGlyph = memo(MuscleAnatomyGlyphInner)
export default MuscleAnatomyGlyph
