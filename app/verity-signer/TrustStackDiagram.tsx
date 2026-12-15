'use client'

import { useState } from 'react'

type Layer = {
  step: string
  title: string
  badge: string
  kind: 'proved' | 'audited' | 'silicon'
  metric: string
  repoUrl: string
  repoLabel: string
  detail: string
}

const LAYERS: Layer[] = [
  {
    step: '01',
    title: 'Keygen, signer, protocol & two-slot journal (Lean 4)',
    badge: 'Proved',
    kind: 'proved',
    metric: '0 sorry · 0 Classical.choice',
    repoUrl: 'https://github.com/Th0rgal/verity-signer/tree/main/Spec',
    repoLabel: 'verity-signer/Spec',
    detail:
      'Proven directly against official ethereum/lean-sphincs: exact 5,646 B signature equivalence (keyed_sign_upstream, signProvisioned_spec), physical approval gate (signed_only), 340,000 lifetime ticket bound across torn power-loss writes (lifetime_limit, torn_write), and full 64 KB SRAM wipe / key non-interference (entire_arena, no_residue, noninterference).'
  },
  {
    step: '02',
    title: 'lean-native RV32IMAC compiler & ELF validators',
    badge: 'Proved',
    kind: 'proved',
    metric: '0 heap · 0 runtime · 0 OS',
    repoUrl: 'https://github.com/Th0rgal/lean-native',
    repoLabel: 'Th0rgal/lean-native',
    detail:
      'Compiles the certified Lean 4 definitions directly to freestanding RV32IMAC with fixed static buffers, certified lowering passes, and reusable ELF translation validators (symbolic BytePath tracking and degree-2 GF(2) ANF validation of the compiled 24-round Keccak-f[1600] permutation).'
  },
  {
    step: '03',
    title: 'Official RISC-V Sail ISA & PMP/PMA memory isolation',
    badge: 'Proved',
    kind: 'proved',
    metric: 'RV32IMAC + C · 495,390-step lift',
    repoUrl: 'https://github.com/Th0rgal/verity-signer/blob/main/verification/SignerSail.lean',
    repoLabel: 'verification/SignerSail.lean',
    detail:
      'Refines lowered 32-bit and compressed RV32C machine instructions and read/write/execute PMP-PMA memory permissions directly against the authoritative RISC-V Sail model across admission/refusal arena wiping, sealReply zeroization, and end-to-end randomizer Keccak-256 execution.'
  },
  {
    step: '04',
    title: 'Bare-metal C99 & RV32 assembly HAL',
    badge: 'Human-auditable',
    kind: 'audited',
    metric: '1,480 LOC (+109 LOC headers)',
    repoUrl: 'https://github.com/Th0rgal/verity-signer/tree/main/plugins/bao1x/hal',
    repoLabel: 'plugins/bao1x/hal + hw/crt0.S',
    detail:
      'Handles stackless reset/trap arena wipe (crt0.S, 72 lines), polled USB CDC, SW2/PC13 confirmation, CrossBar ReRAM, 34 hardware OneWayCounter slots, and the combohash SCE driver (+545 net lines when linking the 5.84 s resident-state sce_fast sponge templates, which are proven equivalent to software Keccak in FastSceEquiv.lean).'
  },
  {
    step: '05',
    title: 'Baochip-1x open silicon (22nm CrossBar Daric)',
    badge: 'IRIS-inspectable',
    kind: 'silicon',
    metric: '5.84 s sign · SW2 USB air-gap',
    repoUrl: 'https://github.com/baochip/baochip-1x',
    repoLabel: 'baochip/baochip-1x',
    detail:
      'Single-chip open-RTL 350 MHz VexRiscv RV32IMAC + hardware Keccak-f[1600] SCE + hardware SW2 USB disconnect mux, packaged with an exposed silicon backside so anyone can verify the physical die non-destructively under ~1050 nm short-wave infrared light (IRIS).'
  }
]

export default function TrustStackDiagram() {
  const [active, setActive] = useState<number>(0)
  const current = LAYERS[active]

  return (
    <figure className="vs-trust not-prose">
      <div className="vs-trust-legend">
        <span className="vs-pill is-proved">
          <i /> Proved in Lean 4 + RISC-V Sail
        </span>
        <span className="vs-pill is-audited">
          <i /> Human-auditable C99 / RV32 ASM
        </span>
        <span className="vs-pill is-silicon">
          <i /> Open RTL &amp; IRIS-inspectable 22nm silicon
        </span>
      </div>

      <div className="vs-trust-stack" role="tablist" aria-label="Verity Signer verification and trust layers">
        {LAYERS.map((layer, idx) => {
          const isSelected = idx === active
          return (
            <button
              key={layer.step}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`vs-trust-item is-${layer.kind}${isSelected ? ' is-active' : ''}`}
              onClick={() => setActive(idx)}
              onPointerEnter={() => setActive(idx)}
            >
              <span className="vs-trust-step">{layer.step}</span>
              <span className="vs-trust-main">
                <span className="vs-trust-title">{layer.title}</span>
                <span className="vs-trust-metric">{layer.metric}</span>
              </span>
              <span className={`vs-trust-badge is-${layer.kind}`}>{layer.badge}</span>
            </button>
          )
        })}
      </div>

      <div className="vs-trust-detail">
        <div className="vs-trust-detail-head">
          <span>
            <strong>Layer {current.step}:</strong> {current.title}
          </span>
          <a href={current.repoUrl} target="_blank" rel="noopener noreferrer" className="vs-trust-link">
            <code>{current.repoLabel}</code>
          </a>
        </div>
        <p className="vs-trust-detail-body">{current.detail}</p>
      </div>
    </figure>
  )
}
