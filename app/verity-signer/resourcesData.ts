export interface OrbNodeDatum {
  id: string
  label: string
  sub: string
  meta: string
  color: string
  note: string
}

export interface OrbLinkDatum {
  id: string
  source: string
  target: string
  value: number
  meta: string
  note: string
}

export interface DagSessionDatum {
  id: string
  label: string
  isCoord: boolean
  model: string
  modelId: string
  color: string
  taskId: string
  turns: number
  tokensM: number
  freshM: number
  startMin: number
  durMin: number
}

export interface SummaryRowDatum {
  id: string
  name: string
  color: string
  role?: string
  note?: string
  sessions: number
  turns: number
  uncachedM: number
  cachedM: number
  outputM: number
  totalM: number
  sharePct: number
}

export const BUCKET_MINUTES = 60
export const MISSION_SPAN_MINUTES = 4740

export const CAMPAIGN_SUMMARY = {
  sessions: 175,
  turns: 16686,
  totalTokens: 2351025211,
  totalM: 2351.03,
  uncachedM: 84.11,
  cachedM: 2257.54,
  outputM: 9.38,
  freshM: 93.49,
  cacheHitPct: 96.02,
  proofSharePct: 87.01
} as const

export const TOTAL_NODES: OrbNodeDatum[] = [
  {
    "id": "m_gpt63",
    "label": "GPT-6.3 Astra",
    "sub": "10,252 turns \u00b7 71 sess",
    "meta": "53.1% share \u00b7 26.6M new in \u00b7 3.86M out",
    "color": "#2f83bf",
    "note": "Primary Lean 4 prover, RV32 binary validation & orchestration"
  },
  {
    "id": "m_carbon",
    "label": "Gemini 4 Carbon",
    "sub": "1,286 turns \u00b7 7 sess",
    "meta": "14.6% share \u00b7 16.8M new in \u00b7 1.39M out",
    "color": "#7c65d6",
    "note": "Theorem interfaces, Classical.choice elimination & exact-HEAD audits"
  },
  {
    "id": "m_neon",
    "label": "Gemini 4 Neon",
    "sub": "913 turns \u00b7 13 sess",
    "meta": "13.3% share \u00b7 28.2M new in \u00b7 1.84M out",
    "color": "#1d9a78",
    "note": "Parallel Sail RV32IMAC refinement, degree-2 ANF permute & fast-SCE waves"
  },
  {
    "id": "m_gpt62",
    "label": "GPT-6.2 Astra",
    "sub": "3,158 turns \u00b7 45 sess",
    "meta": "12.2% share \u00b7 4.1M new in \u00b7 0.95M out",
    "color": "#58a0d4",
    "note": "Scoped subagent proofs, ELF mutant suites & Unicorn trace parity"
  },
  {
    "id": "m_hydrogen",
    "label": "Gemini 4 Hydrogen",
    "sub": "645 turns \u00b7 10 sess",
    "meta": "5.8% share \u00b7 5.6M new in \u00b7 0.95M out",
    "color": "#129690",
    "note": "Linked Keccak absorb/squeeze, Sail memory/control & SCE benchmarks"
  },
  {
    "id": "m_minimax",
    "label": "MiniMax-M4",
    "sub": "135 turns \u00b7 2 sess",
    "meta": "0.5% share \u00b7 0.7M new in \u00b7 0.26M out",
    "color": "#d9822b",
    "note": "Independent second-family security & exact-HEAD audit quorum"
  },
  {
    "id": "m_smart",
    "label": "Orb Smart (/btw)",
    "sub": "297 turns \u00b7 27 sess",
    "meta": "0.4% share \u00b7 2.0M new in \u00b7 0.13M out",
    "color": "#8b8479",
    "note": "Live side-channel workspace inspections & trust-boundary Q&A"
  },
  {
    "id": "t_compiler",
    "label": "lean-native RV32 & ELF",
    "sub": "44.0% \u00b7 8,291 turns",
    "meta": "33.8M new in \u00b7 3.83M out",
    "color": "#2f83bf",
    "note": "Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "t_sphincs",
    "label": "SPHINCS- & protocol",
    "sub": "24.5% \u00b7 4,541 turns",
    "meta": "10.6M new in \u00b7 1.68M out",
    "color": "#1d9a78",
    "note": "Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference"
  },
  {
    "id": "t_sail",
    "label": "RISC-V Sail & PMP/PMA",
    "sub": "18.5% \u00b7 1,760 turns",
    "meta": "25.3M new in \u00b7 2.23M out",
    "color": "#7c65d6",
    "note": "Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "t_audit",
    "label": "Adversarial audits",
    "sub": "6.6% \u00b7 778 turns",
    "meta": "4.8M new in \u00b7 0.62M out",
    "color": "#d9822b",
    "note": "Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "t_silicon",
    "label": "Silicon & demo tooling",
    "sub": "4.5% \u00b7 989 turns",
    "meta": "6.4M new in \u00b7 0.62M out",
    "color": "#8b8479",
    "note": "UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "t_hal",
    "label": "Bare-metal HAL & SCE",
    "sub": "1.9% \u00b7 327 turns",
    "meta": "3.1M new in \u00b7 0.40M out",
    "color": "#cf6a2d",
    "note": "USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  }
]
export const TOTAL_LINKS: OrbLinkDatum[] = [
  {
    "id": "m_gpt63__t_compiler",
    "source": "m_gpt63",
    "target": "t_compiler",
    "value": 644.96,
    "meta": "5,500 turns",
    "note": "GPT-6.3 Astra on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_gpt63__t_sphincs",
    "source": "m_gpt63",
    "target": "t_sphincs",
    "value": 469.82,
    "meta": "3,608 turns",
    "note": "GPT-6.3 Astra on SPHINCS- & protocol: Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference"
  },
  {
    "id": "m_neon__t_sail",
    "source": "m_neon",
    "target": "t_sail",
    "value": 199.68,
    "meta": "566 turns",
    "note": "Gemini 4 Neon on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_gpt62__t_compiler",
    "source": "m_gpt62",
    "target": "t_compiler",
    "value": 173.56,
    "meta": "2,054 turns",
    "note": "GPT-6.2 Astra on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_carbon__t_sail",
    "source": "m_carbon",
    "target": "t_sail",
    "value": 133.94,
    "meta": "513 turns",
    "note": "Gemini 4 Carbon on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_carbon__t_audit",
    "source": "m_carbon",
    "target": "t_audit",
    "value": 115.8,
    "meta": "360 turns",
    "note": "Gemini 4 Carbon on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_gpt62__t_sphincs",
    "source": "m_gpt62",
    "target": "t_sphincs",
    "value": 106.57,
    "meta": "933 turns",
    "note": "GPT-6.2 Astra on SPHINCS- & protocol: Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference"
  },
  {
    "id": "m_neon__t_compiler",
    "source": "m_neon",
    "target": "t_compiler",
    "value": 105.39,
    "meta": "289 turns",
    "note": "Gemini 4 Neon on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_hydrogen__t_compiler",
    "source": "m_hydrogen",
    "target": "t_compiler",
    "value": 62.56,
    "meta": "294 turns",
    "note": "Gemini 4 Hydrogen on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_gpt63__t_sail",
    "source": "m_gpt63",
    "target": "t_sail",
    "value": 53.16,
    "meta": "394 turns",
    "note": "GPT-6.3 Astra on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_gpt63__t_silicon",
    "source": "m_gpt63",
    "target": "t_silicon",
    "value": 52.58,
    "meta": "441 turns",
    "note": "GPT-6.3 Astra on Silicon & demo tooling: UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "m_carbon__t_compiler",
    "source": "m_carbon",
    "target": "t_compiler",
    "value": 46.94,
    "meta": "154 turns",
    "note": "Gemini 4 Carbon on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_hydrogen__t_sail",
    "source": "m_hydrogen",
    "target": "t_sail",
    "value": 46.59,
    "meta": "208 turns",
    "note": "Gemini 4 Hydrogen on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_carbon__t_silicon",
    "source": "m_carbon",
    "target": "t_silicon",
    "value": 42.73,
    "meta": "251 turns",
    "note": "Gemini 4 Carbon on Silicon & demo tooling: UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "m_hydrogen__t_hal",
    "source": "m_hydrogen",
    "target": "t_hal",
    "value": 27.6,
    "meta": "143 turns",
    "note": "Gemini 4 Hydrogen on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_gpt63__t_audit",
    "source": "m_gpt63",
    "target": "t_audit",
    "value": 24.84,
    "meta": "256 turns",
    "note": "GPT-6.3 Astra on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_minimax__t_audit",
    "source": "m_minimax",
    "target": "t_audit",
    "value": 11.96,
    "meta": "135 turns",
    "note": "MiniMax-M4 on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_smart__t_silicon",
    "source": "m_smart",
    "target": "t_silicon",
    "value": 10.54,
    "meta": "297 turns",
    "note": "Orb Smart (/btw) on Silicon & demo tooling: UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "m_neon__t_hal",
    "source": "m_neon",
    "target": "t_hal",
    "value": 7.14,
    "meta": "44 turns",
    "note": "Gemini 4 Neon on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_gpt63__t_hal",
    "source": "m_gpt63",
    "target": "t_hal",
    "value": 3.59,
    "meta": "53 turns",
    "note": "GPT-6.3 Astra on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_gpt62__t_hal",
    "source": "m_gpt62",
    "target": "t_hal",
    "value": 3.57,
    "meta": "79 turns",
    "note": "GPT-6.2 Astra on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_carbon__t_hal",
    "source": "m_carbon",
    "target": "t_hal",
    "value": 3.51,
    "meta": "8 turns",
    "note": "Gemini 4 Carbon on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_gpt62__t_sail",
    "source": "m_gpt62",
    "target": "t_sail",
    "value": 2.54,
    "meta": "79 turns",
    "note": "GPT-6.2 Astra on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_neon__t_audit",
    "source": "m_neon",
    "target": "t_audit",
    "value": 1.03,
    "meta": "14 turns",
    "note": "Gemini 4 Neon on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_gpt62__t_audit",
    "source": "m_gpt62",
    "target": "t_audit",
    "value": 0.42,
    "meta": "13 turns",
    "note": "GPT-6.2 Astra on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  }
]
export const TOTAL_SERIES: Record<string, number[]> = {"all": [0.46, 27.02, 24.4, 24.47, 0.0, 2.52, 4.87, 31.28, 35.94, 30.95, 42.84, 37.76, 41.01, 51.9, 61.06, 49.88, 70.77, 62.42, 66.96, 64.14, 62.26, 70.81, 61.62, 31.42, 16.29, 19.57, 30.73, 22.25, 0.0, 2.96, 0.32, 0.0, 0.0, 28.14, 29.68, 38.75, 45.94, 33.8, 20.43, 44.65, 31.71, 0.0, 0.0, 0.0, 1.55, 8.43, 26.21, 36.0, 41.4, 40.52, 46.6, 6.07, 13.61, 1.28, 0.0, 0.81, 0.0, 2.8, 88.86, 48.75, 38.84, 79.63, 65.73, 23.22, 41.84, 44.43, 21.66, 16.82, 9.44, 10.13, 6.41, 23.35, 65.53, 35.73, 51.94, 26.61, 16.13, 1.67, 87.09], "m_gpt63": [0.46, 27.02, 24.4, 24.47, 0.0, 2.52, 4.87, 30.01, 29.07, 28.03, 28.9, 31.93, 37.27, 37.05, 37.6, 36.87, 35.48, 39.13, 33.97, 37.67, 37.08, 36.35, 39.22, 29.49, 16.17, 19.57, 30.63, 22.25, 0.0, 1.47, 0.0, 0.0, 0.0, 27.08, 29.68, 38.75, 43.74, 33.8, 20.43, 44.65, 31.71, 0.0, 0.0, 0.0, 0.33, 8.43, 26.13, 36.0, 41.4, 40.52, 46.6, 5.94, 13.61, 1.28, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_sphincs": [0.46, 20.4, 24.11, 23.74, 0.0, 2.52, 4.87, 30.01, 22.16, 20.7, 28.9, 31.2, 37.27, 37.05, 37.6, 48.28, 70.77, 62.08, 66.96, 0.0, 0.0, 0.0, 1.34, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.2, 0.0, 3.81, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt63__t_sphincs": [0.46, 20.4, 24.11, 23.74, 0.0, 2.52, 4.87, 30.01, 19.57, 20.7, 28.9, 31.2, 37.27, 37.05, 37.6, 36.87, 35.48, 39.13, 33.97, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.2, 0.0, 3.81, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_hal": [0.0, 0.58, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.73, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 4.7, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.33, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.83, 0.0, 0.0, 0.0, 0.0, 0.0, 10.97, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 7.59, 2.31, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 17.4], "m_gpt63__t_hal": [0.0, 0.58, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.73, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.13, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.33, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.83, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_audit": [0.0, 3.51, 0.0, 0.72, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.34, 0.0, 0.0, 0.0, 0.0, 0.0, 0.08, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 3.44, 3.36, 5.67, 2.66, 1.86, 2.93, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.68, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.55, 0.06, 0.76, 0.0, 0.0, 13.87, 65.53, 5.87, 32.83, 9.31, 0.0, 0.0, 0.0], "m_gpt63__t_audit": [0.0, 3.51, 0.0, 0.72, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 3.44, 3.36, 5.67, 2.66, 1.86, 2.93, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.68, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.57, 11.47, 7.34, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.65, 2.59, 7.98, 5.72, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.49, 3.93, 2.75, 4.22, 0.0, 0.0, 0.0, 0.0, 0.0, 38.33, 39.96, 38.84, 72.0, 24.19, 4.02, 19.67, 37.94, 15.38, 5.84, 6.18, 10.13, 4.64, 7.91, 0.0, 29.57, 8.64, 0.0, 0.0, 0.0, 16.98], "m_gpt63__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 9.5, 7.34, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.65, 2.59, 7.98, 5.72, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.49, 3.93, 2.75, 4.22, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_compiler": [0.0, 2.53, 0.3, 0.0, 0.0, 0.0, 0.0, 0.22, 2.32, 2.92, 13.95, 5.83, 3.75, 14.85, 23.45, 1.6, 0.0, 0.0, 0.0, 64.14, 62.26, 70.66, 55.23, 31.06, 16.17, 19.57, 30.63, 22.25, 0.0, 0.0, 0.0, 0.0, 0.0, 27.08, 26.23, 35.39, 38.07, 30.49, 15.98, 33.74, 25.99, 0.0, 0.0, 0.0, 0.0, 0.92, 12.23, 23.55, 30.89, 26.43, 34.85, 3.19, 8.56, 1.28, 0.0, 0.0, 0.0, 0.0, 33.62, 8.65, 0.0, 7.63, 41.54, 19.21, 22.17, 6.2, 5.73, 3.33, 0.0, 0.0, 1.77, 0.0, 0.0, 0.0, 10.47, 8.42, 10.7, 0.58, 34.87], "m_gpt63__t_compiler": [0.0, 2.53, 0.3, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 37.67, 37.08, 36.35, 38.09, 29.49, 16.17, 19.57, 30.63, 22.25, 0.0, 0.0, 0.0, 0.0, 0.0, 27.08, 26.23, 35.39, 38.07, 30.49, 15.98, 33.74, 25.99, 0.0, 0.0, 0.0, 0.0, 0.92, 12.23, 23.55, 30.89, 26.43, 34.85, 3.19, 8.56, 1.28, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.48, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.14, 0.35, 0.28, 0.12, 0.0, 0.1, 0.0, 0.0, 2.96, 0.32, 0.0, 0.0, 1.07, 0.0, 0.0, 2.2, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.21, 7.51, 11.1, 12.44, 6.71, 5.6, 7.83, 0.13, 0.0, 0.0, 0.0, 0.81, 0.0, 2.8, 5.94, 0.15, 0.0, 0.0, 0.0, 0.0, 0.0, 0.29, 0.0, 0.0, 0.2, 0.0, 0.0, 1.57, 0.0, 0.28, 0.0, 8.88, 5.42, 1.09, 17.85], "m_gpt63__t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.47, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 7.51, 11.02, 12.44, 6.71, 5.6, 7.83, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.79, 6.88, 2.92, 13.95, 5.83, 3.75, 14.85, 23.45, 13.01, 35.3, 23.29, 32.99, 26.47, 25.18, 34.31, 22.06, 1.65, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.57, 1.97, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.22, 2.32, 2.92, 13.95, 5.83, 3.75, 14.85, 23.45, 1.6, 0.0, 0.0, 0.0, 26.47, 25.18, 34.31, 17.15, 1.57, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_sphincs": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.59, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 11.41, 35.3, 22.95, 32.99, 0.0, 0.0, 0.0, 1.34, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.34, 0.0, 0.0, 0.0, 0.0, 0.0, 0.08, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 3.57, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_carbon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.48, 0.32, 0.0, 0.0, 1.07, 0.0, 0.0, 2.2, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.21, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.81, 0.0, 2.8, 11.27, 3.7, 0.0, 32.82, 24.19, 2.27, 4.86, 2.65, 13.21, 9.55, 2.31, 3.87, 1.81, 13.87, 65.53, 35.44, 40.91, 16.69, 6.13, 0.58, 41.36], "m_carbon__t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.48, 0.32, 0.0, 0.0, 1.07, 0.0, 0.0, 2.2, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.21, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.81, 0.0, 2.8, 5.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.29, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.31, 5.01, 0.0, 13.72], "m_hydrogen": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 77.14, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.42, 9.58, 0.0, 41.6], "m_hydrogen__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 27.85, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.42, 9.58, 0.0, 16.71], "m_hydrogen__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 10.97, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 16.64], "m_carbon__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 3.7, 0.0, 32.82, 24.19, 2.27, 4.86, 2.36, 7.12, 5.78, 0.0, 3.87, 0.04, 0.0, 0.0, 29.57, 8.64, 0.0, 0.0, 0.0, 8.72], "m_carbon__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 5.77, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 5.73, 3.33, 0.0, 0.0, 1.77, 0.0, 0.0, 0.0, 10.47, 0.0, 1.12, 0.58, 18.16], "m_carbon__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.35, 0.0, 0.0, 0.0, 0.0, 13.87, 65.53, 5.87, 21.8, 8.38, 0.0, 0.0, 0.0], "m_carbon__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.44, 2.31, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.76], "m_hydrogen__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 38.33, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.26], "m_neon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 44.9, 38.84, 46.81, 41.54, 20.96, 36.98, 41.77, 8.46, 7.27, 6.94, 6.26, 4.6, 7.91, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 36.26, 38.84, 39.18, 0.0, 1.75, 14.81, 35.57, 8.25, 0.06, 6.18, 6.26, 4.6, 7.91, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.2, 0.06, 0.76, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 8.65, 0.0, 7.63, 41.54, 19.21, 22.17, 6.2, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 7.14, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_smart": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.48, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.14, 0.35, 0.28, 0.12, 0.0, 0.1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.08, 0.0, 0.0, 0.0, 0.0, 0.13, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.44, 0.15, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.2, 0.0, 0.0, 1.57, 0.0, 0.28, 0.0, 0.57, 0.42, 1.09, 4.13], "m_smart__t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.48, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.14, 0.35, 0.28, 0.12, 0.0, 0.1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.08, 0.0, 0.0, 0.0, 0.0, 0.13, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.44, 0.15, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.2, 0.0, 0.0, 1.57, 0.0, 0.28, 0.0, 0.57, 0.42, 1.09, 4.13], "m_minimax": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 11.03, 0.93, 0.0, 0.0, 0.0], "m_minimax__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 11.03, 0.93, 0.0, 0.0, 0.0]}

export const FRESH_NODES: OrbNodeDatum[] = [
  {
    "id": "m_gpt63",
    "label": "GPT-6.3 Astra",
    "sub": "10,252 turns \u00b7 71 sess",
    "meta": "32.6% share \u00b7 26.6M new in \u00b7 3.86M out",
    "color": "#2f83bf",
    "note": "Primary Lean 4 prover, RV32 binary validation & orchestration"
  },
  {
    "id": "m_carbon",
    "label": "Gemini 4 Carbon",
    "sub": "1,286 turns \u00b7 7 sess",
    "meta": "19.5% share \u00b7 16.8M new in \u00b7 1.39M out",
    "color": "#7c65d6",
    "note": "Theorem interfaces, Classical.choice elimination & exact-HEAD audits"
  },
  {
    "id": "m_neon",
    "label": "Gemini 4 Neon",
    "sub": "913 turns \u00b7 13 sess",
    "meta": "32.2% share \u00b7 28.2M new in \u00b7 1.84M out",
    "color": "#1d9a78",
    "note": "Parallel Sail RV32IMAC refinement, degree-2 ANF permute & fast-SCE waves"
  },
  {
    "id": "m_gpt62",
    "label": "GPT-6.2 Astra",
    "sub": "3,158 turns \u00b7 45 sess",
    "meta": "5.4% share \u00b7 4.1M new in \u00b7 0.95M out",
    "color": "#58a0d4",
    "note": "Scoped subagent proofs, ELF mutant suites & Unicorn trace parity"
  },
  {
    "id": "m_hydrogen",
    "label": "Gemini 4 Hydrogen",
    "sub": "645 turns \u00b7 10 sess",
    "meta": "7.0% share \u00b7 5.6M new in \u00b7 0.95M out",
    "color": "#129690",
    "note": "Linked Keccak absorb/squeeze, Sail memory/control & SCE benchmarks"
  },
  {
    "id": "m_minimax",
    "label": "MiniMax-M4",
    "sub": "135 turns \u00b7 2 sess",
    "meta": "1.0% share \u00b7 0.7M new in \u00b7 0.26M out",
    "color": "#d9822b",
    "note": "Independent second-family security & exact-HEAD audit quorum"
  },
  {
    "id": "m_smart",
    "label": "Orb Smart (/btw)",
    "sub": "297 turns \u00b7 27 sess",
    "meta": "2.3% share \u00b7 2.0M new in \u00b7 0.13M out",
    "color": "#8b8479",
    "note": "Live side-channel workspace inspections & trust-boundary Q&A"
  },
  {
    "id": "t_compiler",
    "label": "lean-native RV32 & ELF",
    "sub": "40.3% \u00b7 8,291 turns",
    "meta": "33.8M new in \u00b7 3.83M out",
    "color": "#2f83bf",
    "note": "Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "t_sphincs",
    "label": "SPHINCS- & protocol",
    "sub": "13.2% \u00b7 4,541 turns",
    "meta": "10.6M new in \u00b7 1.68M out",
    "color": "#1d9a78",
    "note": "Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference"
  },
  {
    "id": "t_sail",
    "label": "RISC-V Sail & PMP/PMA",
    "sub": "29.5% \u00b7 1,760 turns",
    "meta": "25.3M new in \u00b7 2.23M out",
    "color": "#7c65d6",
    "note": "Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "t_audit",
    "label": "Adversarial audits",
    "sub": "5.8% \u00b7 778 turns",
    "meta": "4.8M new in \u00b7 0.62M out",
    "color": "#d9822b",
    "note": "Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "t_silicon",
    "label": "Silicon & demo tooling",
    "sub": "7.5% \u00b7 989 turns",
    "meta": "6.4M new in \u00b7 0.62M out",
    "color": "#8b8479",
    "note": "UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "t_hal",
    "label": "Bare-metal HAL & SCE",
    "sub": "3.8% \u00b7 327 turns",
    "meta": "3.1M new in \u00b7 0.40M out",
    "color": "#cf6a2d",
    "note": "USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  }
]
export const FRESH_LINKS: OrbLinkDatum[] = [
  {
    "id": "m_neon__t_sail",
    "source": "m_neon",
    "target": "t_sail",
    "value": 15.77,
    "meta": "566 turns",
    "note": "Gemini 4 Neon on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_gpt63__t_compiler",
    "source": "m_gpt63",
    "target": "t_compiler",
    "value": 15.18,
    "meta": "5,500 turns",
    "note": "GPT-6.3 Astra on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_neon__t_compiler",
    "source": "m_neon",
    "target": "t_compiler",
    "value": 13.09,
    "meta": "289 turns",
    "note": "Gemini 4 Neon on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_gpt63__t_sphincs",
    "source": "m_gpt63",
    "target": "t_sphincs",
    "value": 10.64,
    "meta": "3,608 turns",
    "note": "GPT-6.3 Astra on SPHINCS- & protocol: Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference"
  },
  {
    "id": "m_carbon__t_sail",
    "source": "m_carbon",
    "target": "t_sail",
    "value": 8.52,
    "meta": "513 turns",
    "note": "Gemini 4 Carbon on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_carbon__t_compiler",
    "source": "m_carbon",
    "target": "t_compiler",
    "value": 3.65,
    "meta": "154 turns",
    "note": "Gemini 4 Carbon on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_gpt62__t_compiler",
    "source": "m_gpt62",
    "target": "t_compiler",
    "value": 3.04,
    "meta": "2,054 turns",
    "note": "GPT-6.2 Astra on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_carbon__t_audit",
    "source": "m_carbon",
    "target": "t_audit",
    "value": 2.96,
    "meta": "360 turns",
    "note": "Gemini 4 Carbon on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_hydrogen__t_compiler",
    "source": "m_hydrogen",
    "target": "t_compiler",
    "value": 2.71,
    "meta": "294 turns",
    "note": "Gemini 4 Hydrogen on lean-native RV32 & ELF: Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof"
  },
  {
    "id": "m_carbon__t_silicon",
    "source": "m_carbon",
    "target": "t_silicon",
    "value": 2.61,
    "meta": "251 turns",
    "note": "Gemini 4 Carbon on Silicon & demo tooling: UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "m_gpt63__t_silicon",
    "source": "m_gpt63",
    "target": "t_silicon",
    "value": 2.21,
    "meta": "441 turns",
    "note": "GPT-6.3 Astra on Silicon & demo tooling: UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "m_smart__t_silicon",
    "source": "m_smart",
    "target": "t_silicon",
    "value": 2.17,
    "meta": "297 turns",
    "note": "Orb Smart (/btw) on Silicon & demo tooling: UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI"
  },
  {
    "id": "m_hydrogen__t_hal",
    "source": "m_hydrogen",
    "target": "t_hal",
    "value": 2.01,
    "meta": "143 turns",
    "note": "Gemini 4 Hydrogen on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_hydrogen__t_sail",
    "source": "m_hydrogen",
    "target": "t_sail",
    "value": 1.84,
    "meta": "208 turns",
    "note": "Gemini 4 Hydrogen on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_gpt62__t_sphincs",
    "source": "m_gpt62",
    "target": "t_sphincs",
    "value": 1.66,
    "meta": "933 turns",
    "note": "GPT-6.2 Astra on SPHINCS- & protocol: Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference"
  },
  {
    "id": "m_gpt63__t_sail",
    "source": "m_gpt63",
    "target": "t_sail",
    "value": 1.3,
    "meta": "394 turns",
    "note": "GPT-6.3 Astra on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_gpt63__t_audit",
    "source": "m_gpt63",
    "target": "t_audit",
    "value": 1.03,
    "meta": "256 turns",
    "note": "GPT-6.3 Astra on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_minimax__t_audit",
    "source": "m_minimax",
    "target": "t_audit",
    "value": 0.96,
    "meta": "135 turns",
    "note": "MiniMax-M4 on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_neon__t_hal",
    "source": "m_neon",
    "target": "t_hal",
    "value": 0.78,
    "meta": "44 turns",
    "note": "Gemini 4 Neon on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_carbon__t_hal",
    "source": "m_carbon",
    "target": "t_hal",
    "value": 0.48,
    "meta": "8 turns",
    "note": "Gemini 4 Carbon on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_neon__t_audit",
    "source": "m_neon",
    "target": "t_audit",
    "value": 0.45,
    "meta": "14 turns",
    "note": "Gemini 4 Neon on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  },
  {
    "id": "m_gpt62__t_hal",
    "source": "m_gpt62",
    "target": "t_hal",
    "value": 0.14,
    "meta": "79 turns",
    "note": "GPT-6.2 Astra on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_gpt62__t_sail",
    "source": "m_gpt62",
    "target": "t_sail",
    "value": 0.12,
    "meta": "79 turns",
    "note": "GPT-6.2 Astra on RISC-V Sail & PMP/PMA: Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift"
  },
  {
    "id": "m_gpt63__t_hal",
    "source": "m_gpt63",
    "target": "t_hal",
    "value": 0.11,
    "meta": "53 turns",
    "note": "GPT-6.3 Astra on Bare-metal HAL & SCE: USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv"
  },
  {
    "id": "m_gpt62__t_audit",
    "source": "m_gpt62",
    "target": "t_audit",
    "value": 0.05,
    "meta": "13 turns",
    "note": "GPT-6.2 Astra on Adversarial audits: Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants"
  }
]
export const FRESH_SERIES: Record<string, number[]> = {"all": [0.067, 0.726, 0.517, 0.636, 0.0, 0.185, 0.204, 0.623, 1.248, 0.92, 1.313, 0.919, 0.65, 1.469, 0.937, 0.806, 1.091, 0.805, 1.583, 0.825, 1.037, 0.896, 0.886, 1.032, 0.583, 0.515, 0.826, 0.468, 0.0, 0.274, 0.014, 0.0, 0.0, 1.183, 0.989, 0.608, 1.378, 1.234, 0.961, 0.992, 0.99, 0.0, 0.0, 0.0, 0.169, 0.167, 0.83, 1.013, 1.066, 1.155, 1.093, 0.068, 0.465, 0.028, 0.0, 0.209, 0.0, 0.148, 3.366, 2.303, 2.371, 4.392, 4.823, 5.735, 4.35, 2.241, 2.144, 1.191, 1.254, 0.63, 2.197, 4.543, 1.971, 2.21, 3.106, 1.455, 0.681, 0.101, 5.628], "m_gpt63": [0.067, 0.726, 0.517, 0.636, 0.0, 0.185, 0.204, 0.442, 0.816, 0.649, 0.687, 0.699, 0.49, 1.052, 0.772, 0.547, 0.831, 0.566, 0.965, 0.551, 0.761, 0.543, 0.497, 0.877, 0.54, 0.515, 0.808, 0.468, 0.0, 0.149, 0.0, 0.0, 0.0, 1.065, 0.989, 0.608, 1.216, 1.234, 0.961, 0.992, 0.99, 0.0, 0.0, 0.0, 0.008, 0.167, 0.813, 1.013, 1.066, 1.155, 1.093, 0.049, 0.465, 0.028, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_sphincs": [0.067, 0.45, 0.485, 0.585, 0.0, 0.185, 0.204, 0.442, 1.002, 0.623, 0.687, 0.678, 0.49, 1.052, 0.772, 0.794, 1.091, 0.775, 1.583, 0.0, 0.0, 0.0, 0.054, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.107, 0.0, 0.175, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt63__t_sphincs": [0.067, 0.45, 0.485, 0.585, 0.0, 0.185, 0.204, 0.442, 0.732, 0.623, 0.687, 0.678, 0.49, 1.052, 0.772, 0.547, 0.831, 0.566, 0.965, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.107, 0.0, 0.175, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_hal": [0.0, 0.011, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.022, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.166, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.008, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.044, 0.0, 0.0, 0.0, 0.0, 0.0, 0.473, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.797, 0.031, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.975], "m_gpt63__t_hal": [0.0, 0.011, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.022, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.023, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.008, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.044, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_audit": [0.0, 0.134, 0.0, 0.051, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.03, 0.0, 0.0, 0.0, 0.0, 0.0, 0.02, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.11, 0.071, 0.233, 0.232, 0.089, 0.056, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.052, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.099, 0.062, 0.293, 0.0, 0.0, 0.597, 1.971, 0.055, 1.12, 0.174, 0.0, 0.0, 0.0], "m_gpt63__t_audit": [0.0, 0.134, 0.0, 0.051, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.11, 0.071, 0.233, 0.232, 0.089, 0.056, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.052, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.046, 0.156, 0.026, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.159, 0.404, 0.098, 0.048, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.112, 0.047, 0.026, 0.292, 0.0, 0.0, 0.0, 0.0, 0.0, 1.149, 1.758, 2.371, 3.951, 0.787, 1.294, 1.063, 1.883, 1.327, 0.166, 0.855, 0.63, 1.551, 3.024, 0.0, 2.112, 0.737, 0.0, 0.0, 0.0, 1.465], "m_gpt63__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.084, 0.026, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.159, 0.404, 0.098, 0.048, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.112, 0.047, 0.026, 0.292, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_compiler": [0.0, 0.131, 0.032, 0.0, 0.0, 0.0, 0.0, 0.022, 0.091, 0.271, 0.626, 0.219, 0.16, 0.417, 0.165, 0.012, 0.0, 0.0, 0.0, 0.825, 1.037, 0.869, 0.579, 0.954, 0.54, 0.515, 0.808, 0.468, 0.0, 0.0, 0.0, 0.0, 0.0, 1.065, 0.879, 0.537, 0.983, 0.843, 0.467, 0.837, 0.941, 0.0, 0.0, 0.0, 0.0, 0.022, 0.16, 0.385, 0.752, 0.539, 0.89, 0.023, 0.129, 0.028, 0.0, 0.0, 0.0, 0.0, 1.542, 0.536, 0.0, 0.441, 4.036, 4.441, 3.287, 0.352, 0.717, 0.165, 0.0, 0.0, 0.646, 0.0, 0.0, 0.0, 1.249, 0.492, 0.429, 0.009, 1.114], "m_gpt63__t_compiler": [0.0, 0.131, 0.032, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.551, 0.761, 0.543, 0.475, 0.877, 0.54, 0.515, 0.808, 0.468, 0.0, 0.0, 0.0, 0.0, 0.0, 1.065, 0.879, 0.537, 0.983, 0.843, 0.467, 0.837, 0.941, 0.0, 0.0, 0.0, 0.0, 0.022, 0.16, 0.385, 0.752, 0.539, 0.89, 0.023, 0.129, 0.028, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.113, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.027, 0.088, 0.059, 0.042, 0.0, 0.018, 0.0, 0.0, 0.274, 0.014, 0.0, 0.0, 0.118, 0.0, 0.0, 0.162, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.161, 0.145, 0.511, 0.628, 0.139, 0.503, 0.156, 0.019, 0.0, 0.0, 0.0, 0.209, 0.0, 0.148, 0.202, 0.01, 0.0, 0.0, 0.0, 0.0, 0.0, 0.007, 0.0, 0.0, 0.075, 0.0, 0.0, 0.922, 0.0, 0.042, 0.0, 0.788, 0.252, 0.092, 1.074], "m_gpt63__t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.149, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.145, 0.494, 0.628, 0.139, 0.503, 0.156, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.068, 0.432, 0.271, 0.626, 0.219, 0.16, 0.417, 0.165, 0.259, 0.26, 0.24, 0.618, 0.274, 0.276, 0.326, 0.301, 0.096, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.046, 0.072, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.022, 0.091, 0.271, 0.626, 0.219, 0.16, 0.417, 0.165, 0.012, 0.0, 0.0, 0.0, 0.274, 0.276, 0.326, 0.104, 0.077, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_sphincs": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.27, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.247, 0.26, 0.21, 0.618, 0.0, 0.0, 0.0, 0.054, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.03, 0.0, 0.0, 0.0, 0.0, 0.0, 0.02, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_gpt62__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.144, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_carbon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.125, 0.014, 0.0, 0.0, 0.118, 0.0, 0.0, 0.162, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.161, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.209, 0.0, 0.148, 0.489, 0.411, 0.0, 1.397, 0.787, 0.326, 0.164, 0.345, 1.962, 0.315, 0.031, 0.095, 0.651, 0.597, 1.971, 2.167, 2.255, 0.594, 0.496, 0.009, 2.229], "m_carbon__t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.125, 0.014, 0.0, 0.0, 0.118, 0.0, 0.0, 0.162, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.161, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.209, 0.0, 0.148, 0.158, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.007, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.531, 0.204, 0.0, 0.779], "m_hydrogen": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.834, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.492, 0.137, 0.0, 3.104], "m_hydrogen__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.212, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.492, 0.137, 0.0, 0.87], "m_hydrogen__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.473, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.541], "m_carbon__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.411, 0.0, 1.397, 0.787, 0.326, 0.164, 0.338, 1.242, 0.131, 0.0, 0.095, 0.005, 0.0, 0.0, 2.112, 0.737, 0.0, 0.0, 0.0, 0.772], "m_carbon__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.33, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.717, 0.165, 0.0, 0.0, 0.646, 0.0, 0.0, 0.0, 1.249, 0.0, 0.292, 0.009, 0.243], "m_carbon__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.003, 0.0, 0.0, 0.0, 0.0, 0.597, 1.971, 0.055, 0.269, 0.064, 0.0, 0.0, 0.0], "m_carbon__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.019, 0.031, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.434], "m_hydrogen__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.149, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.693], "m_neon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.883, 2.371, 2.995, 4.036, 5.41, 4.186, 1.896, 0.182, 0.876, 1.149, 0.535, 1.545, 3.024, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_sail": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.347, 2.371, 2.555, 0.0, 0.969, 0.899, 1.544, 0.086, 0.036, 0.855, 0.535, 1.545, 3.024, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.096, 0.062, 0.293, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_compiler": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.536, 0.0, 0.441, 4.036, 4.441, 3.287, 0.352, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_neon__t_hal": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.778, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "m_smart": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.113, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.027, 0.088, 0.059, 0.042, 0.0, 0.018, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.017, 0.0, 0.0, 0.0, 0.0, 0.019, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.044, 0.01, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.075, 0.0, 0.0, 0.922, 0.0, 0.042, 0.0, 0.258, 0.048, 0.092, 0.295], "m_smart__t_silicon": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.113, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.027, 0.088, 0.059, 0.042, 0.0, 0.018, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.017, 0.0, 0.0, 0.0, 0.0, 0.019, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.044, 0.01, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.075, 0.0, 0.0, 0.922, 0.0, 0.042, 0.0, 0.258, 0.048, 0.092, 0.295], "m_minimax": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.851, 0.111, 0.0, 0.0, 0.0], "m_minimax__t_audit": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.851, 0.111, 0.0, 0.0, 0.0]}

export const DAG_SESSIONS: DagSessionDatum[] = [
  {
    "id": "e770ed-9f28",
    "label": "Coordinator \u00b7 Sail + Fast-SCE + Silicon",
    "isCoord": true,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_audit",
    "turns": 1063,
    "tokensM": 300.5,
    "freshM": 14.44,
    "startMin": 3331,
    "durMin": 1408
  },
  {
    "id": "78cc05-6ff7",
    "label": "Coordinator \u00b7 Baochip + lean-native",
    "isCoord": true,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_compiler",
    "turns": 7876,
    "tokensM": 1061.2,
    "freshM": 23.9,
    "startMin": 24,
    "durMin": 3196
  },
  {
    "id": "78cc05-30df",
    "label": "Coordinator \u00b7 Baochip + lean-native",
    "isCoord": true,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_compiler",
    "turns": 741,
    "tokensM": 96.3,
    "freshM": 1.11,
    "startMin": 909,
    "durMin": 430
  },
  {
    "id": "447bd9-7456",
    "label": "Coordinator \u00b7 Baochip + lean-native",
    "isCoord": true,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_compiler",
    "turns": 458,
    "tokensM": 45.5,
    "freshM": 1.75,
    "startMin": 1415,
    "durMin": 1357
  },
  {
    "id": "03556b-33ae",
    "label": "Coordinator \u00b7 Baochip + lean-native",
    "isCoord": true,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_compiler",
    "turns": 230,
    "tokensM": 25.5,
    "freshM": 0.57,
    "startMin": 2303,
    "durMin": 557
  },
  {
    "id": "f8ad3f-3584",
    "label": "Coordinator \u00b7 Baochip + lean-native",
    "isCoord": true,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_sail",
    "turns": 289,
    "tokensM": 34.2,
    "freshM": 0.6,
    "startMin": 2816,
    "durMin": 326
  },
  {
    "id": "78cc05-7c46",
    "label": "Coordinator \u00b7 Baochip + lean-native",
    "isCoord": true,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_sphincs",
    "turns": 877,
    "tokensM": 109.8,
    "freshM": 1.24,
    "startMin": 909,
    "durMin": 429
  },
  {
    "id": "9dadad-c679",
    "label": "Review only. Previous reader fork unavailable. In yo",
    "isCoord": false,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_audit",
    "turns": 179,
    "tokensM": 19.9,
    "freshM": 0.79,
    "startMin": 2065,
    "durMin": 292
  },
  {
    "id": "c62db6-ac86",
    "label": "Security audit: lean-native #264, verity-signer #4 |",
    "isCoord": false,
    "model": "MiniMax-M4",
    "modelId": "m_minimax",
    "color": "#d9822b",
    "taskId": "t_audit",
    "turns": 113,
    "tokensM": 9.7,
    "freshM": 0.61,
    "startMin": 4473,
    "durMin": 17
  },
  {
    "id": "78cc05-17da",
    "label": "Own ONLY leankey/scripts/validate_rv32_ack.py, exten",
    "isCoord": false,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_compiler",
    "turns": 62,
    "tokensM": 2.6,
    "freshM": 0.09,
    "startMin": 616,
    "durMin": 15
  },
  {
    "id": "78cc05-5431",
    "label": "Own only leankey/scripts/validate_rv32_ack.py, bind ",
    "isCoord": false,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_compiler",
    "turns": 97,
    "tokensM": 4.8,
    "freshM": 0.08,
    "startMin": 643,
    "durMin": 24
  },
  {
    "id": "78cc05-1e7a",
    "label": "Own only leankey/verification/RV32SeventhGate.lean a",
    "isCoord": false,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_compiler",
    "turns": 150,
    "tokensM": 15.0,
    "freshM": 0.22,
    "startMin": 763,
    "durMin": 134
  },
  {
    "id": "78cc05-13a0",
    "label": "Own only leankey/verification/RV32SeventhLoad.lean a",
    "isCoord": false,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_compiler",
    "turns": 159,
    "tokensM": 14.3,
    "freshM": 0.25,
    "startMin": 763,
    "durMin": 135
  },
  {
    "id": "78cc05-606c",
    "label": "Own only leankey/scripts/validate_rv32_ack.py, exten",
    "isCoord": false,
    "model": "GPT-6.2 Astra",
    "modelId": "m_gpt62",
    "color": "#58a0d4",
    "taskId": "t_compiler",
    "turns": 146,
    "tokensM": 12.2,
    "freshM": 0.23,
    "startMin": 763,
    "durMin": 140
  },
  {
    "id": "6b138d-376f",
    "label": "Use existing isolated worktree /var/lib/spark-admin/",
    "isCoord": false,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_compiler",
    "turns": 198,
    "tokensM": 18.8,
    "freshM": 0.61,
    "startMin": 1415,
    "durMin": 894
  },
  {
    "id": "8b1f23-13a1",
    "label": "Use existing isolated worktree /var/lib/spark-admin/",
    "isCoord": false,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_compiler",
    "turns": 96,
    "tokensM": 7.4,
    "freshM": 0.29,
    "startMin": 1415,
    "durMin": 650
  },
  {
    "id": "b39140-85c2",
    "label": "Isolated clone --depth=1 -b proof/rv32-copy-range ht",
    "isCoord": false,
    "model": "GPT-6.3 Astra",
    "modelId": "m_gpt63",
    "color": "#2f83bf",
    "taskId": "t_compiler",
    "turns": 74,
    "tokensM": 4.9,
    "freshM": 0.18,
    "startMin": 1513,
    "durMin": 556
  },
  {
    "id": "e770ed-7838",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_compiler",
    "turns": 72,
    "tokensM": 14.0,
    "freshM": 0.67,
    "startMin": 3490,
    "durMin": 19
  },
  {
    "id": "e770ed-b6f5",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_compiler",
    "turns": 60,
    "tokensM": 13.8,
    "freshM": 0.54,
    "startMin": 3490,
    "durMin": 19
  },
  {
    "id": "e770ed-8f80",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_compiler",
    "turns": 35,
    "tokensM": 5.8,
    "freshM": 0.33,
    "startMin": 3491,
    "durMin": 19
  },
  {
    "id": "76fc3e-5634",
    "label": "Wave 1 Contract WS2A completion :: {\"type\":\"text\",\"t",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_compiler",
    "turns": 42,
    "tokensM": 8.6,
    "freshM": 0.54,
    "startMin": 3553,
    "durMin": 35
  },
  {
    "id": "fabe19-11db",
    "label": "Continuation request :: {\"type\":\"text\",\"text\":\"Conti",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_compiler",
    "turns": 199,
    "tokensM": 88.3,
    "freshM": 12.0,
    "startMin": 3691,
    "durMin": 190
  },
  {
    "id": "9a81f7-03c5",
    "label": "WS2D Randomizer E2E contract execution :: {\"type\":\"t",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_compiler",
    "turns": 48,
    "tokensM": 8.5,
    "freshM": 0.55,
    "startMin": 3887,
    "durMin": 52
  },
  {
    "id": "e770ed-6427",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_compiler",
    "turns": 103,
    "tokensM": 18.0,
    "freshM": 0.63,
    "startMin": 4534,
    "durMin": 56
  },
  {
    "id": "e770ed-985f",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_compiler",
    "turns": 59,
    "tokensM": 16.7,
    "freshM": 0.87,
    "startMin": 4692,
    "durMin": 15
  },
  {
    "id": "e770ed-95df",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_hal",
    "turns": 67,
    "tokensM": 11.0,
    "freshM": 0.47,
    "startMin": 3490,
    "durMin": 19
  },
  {
    "id": "9e749a-0df8",
    "label": "Remediation Contract R1 on fix/ws3-ws2 :: {\"type\":\"t",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_hal",
    "turns": 44,
    "tokensM": 7.1,
    "freshM": 0.78,
    "startMin": 4030,
    "durMin": 46
  },
  {
    "id": "e770ed-f5e3",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_hal",
    "turns": 36,
    "tokensM": 5.9,
    "freshM": 0.52,
    "startMin": 4692,
    "durMin": 15
  },
  {
    "id": "e770ed-cff2",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_hal",
    "turns": 40,
    "tokensM": 10.7,
    "freshM": 1.02,
    "startMin": 4692,
    "durMin": 15
  },
  {
    "id": "e770ed-02ee",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_sail",
    "turns": 74,
    "tokensM": 15.8,
    "freshM": 0.5,
    "startMin": 3490,
    "durMin": 29
  },
  {
    "id": "e770ed-08a7",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_sail",
    "turns": 94,
    "tokensM": 22.5,
    "freshM": 0.65,
    "startMin": 3490,
    "durMin": 30
  },
  {
    "id": "24d0c9-9c58",
    "label": "Finish Wave 1 Contract WS1A_SAIL_RVC :: {\"type\":\"tex",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 152,
    "tokensM": 37.9,
    "freshM": 2.84,
    "startMin": 3556,
    "durMin": 118
  },
  {
    "id": "3f1f90-95cd",
    "label": "WS1B RV32 Sail control and memory verification :: {\"",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 151,
    "tokensM": 76.4,
    "freshM": 3.44,
    "startMin": 3588,
    "durMin": 103
  },
  {
    "id": "e770ed-2aaa",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_sail",
    "turns": 29,
    "tokensM": 6.8,
    "freshM": 0.45,
    "startMin": 3729,
    "durMin": 15
  },
  {
    "id": "de50ca-1a42",
    "label": "Wave 1 Contract WS1C execution :: {\"type\":\"text\",\"te",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 117,
    "tokensM": 60.4,
    "freshM": 3.5,
    "startMin": 3820,
    "durMin": 156
  },
  {
    "id": "e770ed-a5bc",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_sail",
    "turns": 35,
    "tokensM": 10.9,
    "freshM": 1.0,
    "startMin": 4012,
    "durMin": 15
  },
  {
    "id": "4e73ab-52e2",
    "label": "Execute Remediation Contract R2 (FIX_WS1_SAIL.md) ::",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 29,
    "tokensM": 6.2,
    "freshM": 0.89,
    "startMin": 4078,
    "durMin": 47
  },
  {
    "id": "ef7fa0-6daf",
    "label": "New session - 2026-12-15T08:04:17.192Z :: {\"type\":\"t",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 46,
    "tokensM": 6.2,
    "freshM": 0.51,
    "startMin": 4144,
    "durMin": 46
  },
  {
    "id": "d8dcaf-9a3e",
    "label": "Refactor RV32 Sail scripts and AxiomAudit.lean :: {\"",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 30,
    "tokensM": 3.6,
    "freshM": 0.8,
    "startMin": 4199,
    "durMin": 47
  },
  {
    "id": "a9ae31-40a7",
    "label": "Finalize RV32 Sail signer verification :: {\"type\":\"t",
    "isCoord": false,
    "model": "Gemini 4 Neon",
    "modelId": "m_neon",
    "color": "#1d9a78",
    "taskId": "t_sail",
    "turns": 30,
    "tokensM": 7.4,
    "freshM": 3.57,
    "startMin": 4251,
    "durMin": 57
  },
  {
    "id": "e770ed-6a72",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_sail",
    "turns": 29,
    "tokensM": 6.0,
    "freshM": 0.7,
    "startMin": 4461,
    "durMin": 15
  },
  {
    "id": "e770ed-3a85",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Hydrogen",
    "modelId": "m_hydrogen",
    "color": "#129690",
    "taskId": "t_sail",
    "turns": 40,
    "tokensM": 8.3,
    "freshM": 0.69,
    "startMin": 4692,
    "durMin": 15
  },
  {
    "id": "e770ed-0c94",
    "label": "",
    "isCoord": false,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_sail",
    "turns": 23,
    "tokensM": 6.5,
    "freshM": 0.72,
    "startMin": 4692,
    "durMin": 15
  },
  {
    "id": "e10872-175d",
    "label": "Coordinator Earlier turns ran under a previous sessi",
    "isCoord": false,
    "model": "Gemini 4 Carbon",
    "modelId": "m_carbon",
    "color": "#7c65d6",
    "taskId": "t_silicon",
    "turns": 72,
    "tokensM": 6.3,
    "freshM": 0.58,
    "startMin": 1784,
    "durMin": 888
  }
]
export const MODEL_ROWS: SummaryRowDatum[] = [
  {
    "id": "m_gpt63",
    "name": "GPT-6.3 Astra",
    "color": "#2f83bf",
    "role": "Primary Lean 4 prover, RV32 binary validation & orchestration",
    "sessions": 71,
    "turns": 10252,
    "uncachedM": 26.61,
    "cachedM": 1218.49,
    "outputM": 3.86,
    "totalM": 1248.96,
    "sharePct": 53.12
  },
  {
    "id": "m_carbon",
    "name": "Gemini 4 Carbon",
    "color": "#7c65d6",
    "role": "Theorem interfaces, Classical.choice elimination & exact-HEAD audits",
    "sessions": 7,
    "turns": 1286,
    "uncachedM": 16.83,
    "cachedM": 324.69,
    "outputM": 1.39,
    "totalM": 342.91,
    "sharePct": 14.59
  },
  {
    "id": "m_neon",
    "name": "Gemini 4 Neon",
    "color": "#1d9a78",
    "role": "Parallel Sail RV32IMAC refinement, degree-2 ANF permute & fast-SCE waves",
    "sessions": 13,
    "turns": 913,
    "uncachedM": 28.24,
    "cachedM": 283.15,
    "outputM": 1.84,
    "totalM": 313.24,
    "sharePct": 13.32
  },
  {
    "id": "m_gpt62",
    "name": "GPT-6.2 Astra",
    "color": "#58a0d4",
    "role": "Scoped subagent proofs, ELF mutant suites & Unicorn trace parity",
    "sessions": 45,
    "turns": 3158,
    "uncachedM": 4.06,
    "cachedM": 281.65,
    "outputM": 0.95,
    "totalM": 286.66,
    "sharePct": 12.19
  },
  {
    "id": "m_hydrogen",
    "name": "Gemini 4 Hydrogen",
    "color": "#129690",
    "role": "Linked Keccak absorb/squeeze, Sail memory/control & SCE benchmarks",
    "sessions": 10,
    "turns": 645,
    "uncachedM": 5.62,
    "cachedM": 130.18,
    "outputM": 0.95,
    "totalM": 136.75,
    "sharePct": 5.82
  },
  {
    "id": "m_minimax",
    "name": "MiniMax-M4",
    "color": "#d9822b",
    "role": "Independent second-family security & exact-HEAD audit quorum",
    "sessions": 2,
    "turns": 135,
    "uncachedM": 0.7,
    "cachedM": 11.0,
    "outputM": 0.26,
    "totalM": 11.96,
    "sharePct": 0.51
  },
  {
    "id": "m_smart",
    "name": "Orb Smart (/btw)",
    "color": "#8b8479",
    "role": "Live side-channel workspace inspections & trust-boundary Q&A",
    "sessions": 27,
    "turns": 297,
    "uncachedM": 2.04,
    "cachedM": 8.37,
    "outputM": 0.13,
    "totalM": 10.54,
    "sharePct": 0.45
  }
]
export const TASK_ROWS: SummaryRowDatum[] = [
  {
    "id": "t_compiler",
    "name": "lean-native RV32 & ELF",
    "color": "#2f83bf",
    "note": "Freestanding RV32IMAC lowering, BytePath & degree-2 ANF validators, 24-round Keccak ELF proof",
    "sessions": 102,
    "turns": 8291,
    "uncachedM": 33.84,
    "cachedM": 995.74,
    "outputM": 3.83,
    "totalM": 1033.41,
    "sharePct": 43.96
  },
  {
    "id": "t_sphincs",
    "name": "SPHINCS- & protocol",
    "color": "#1d9a78",
    "note": "Keygen, WOTS+C, FORS, Merkle, two-slot torn-write journal, 340k ticket cap & 64 KB non-interference",
    "sessions": 14,
    "turns": 4541,
    "uncachedM": 10.62,
    "cachedM": 564.09,
    "outputM": 1.68,
    "totalM": 576.4,
    "sharePct": 24.52
  },
  {
    "id": "t_sail",
    "name": "RISC-V Sail & PMP/PMA",
    "color": "#7c65d6",
    "note": "Unified RV32IMAC + RV32C Sail refinement, .rodata/SRAM PMP-PMA permissions & 495,390-step Sail lift",
    "sessions": 22,
    "turns": 1760,
    "uncachedM": 25.31,
    "cachedM": 408.37,
    "outputM": 2.23,
    "totalM": 435.9,
    "sharePct": 18.54
  },
  {
    "id": "t_audit",
    "name": "Adversarial audits",
    "color": "#d9822b",
    "note": "Exact-HEAD read-only security reviews, axiom-cone checks (0 sorryAx, 0 Classical.choice) & ELF mutants",
    "sessions": 12,
    "turns": 778,
    "uncachedM": 4.83,
    "cachedM": 148.59,
    "outputM": 0.62,
    "totalM": 154.04,
    "sharePct": 6.55
  },
  {
    "id": "t_silicon",
    "name": "Silicon & demo tooling",
    "color": "#8b8479",
    "note": "UF2 boot1 flashing, physical SW2 air-gapped signing receipts, Unicorn parity & terminal UI",
    "sessions": 34,
    "turns": 989,
    "uncachedM": 6.38,
    "cachedM": 98.85,
    "outputM": 0.62,
    "totalM": 105.85,
    "sharePct": 4.5
  },
  {
    "id": "t_hal",
    "name": "Bare-metal HAL & SCE",
    "color": "#cf6a2d",
    "note": "USB CDC, PC13/SW2, ReRAM + 34 one-way counters, resident combohash templates (427.6s -> 5.84s) & FastSceEquiv",
    "sessions": 9,
    "turns": 327,
    "uncachedM": 3.13,
    "cachedM": 41.9,
    "outputM": 0.4,
    "totalM": 45.42,
    "sharePct": 1.93
  }
]
