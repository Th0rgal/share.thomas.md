import type { Metadata } from 'next'
import Mermaid from '../components/Mermaid'
import VerityOrbResources from './VerityOrbResources'
import {
  BAOCHIP_URL,
  LEAN_NATIVE_URL,
  LEAN_SPHINCS_URL,
  MERMAID_TRUST_STACK,
  PAGE_TITLE,
  VERITY_SIGNER_URL,
  YOUTUBE_EMBED_URL,
  YOUTUBE_WATCH_URL
} from './data'
import { CAMPAIGN_SUMMARY } from './resourcesData'
import './verity-signer.css'

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description:
    'Formally verified post-quantum Ethereum hardware signer on open 22nm Baochip-1x silicon, compiled from Lean 4 to freestanding RV32IMAC via lean-native and checked against RISC-V Sail.',
  alternates: {
    canonical: 'https://share.thomas.md/verity-signer',
    types: {
      'text/markdown': 'https://share.thomas.md/verity-signer.md'
    }
  },
  robots: { index: false },
  openGraph: {
    title: PAGE_TITLE,
    description:
      'Removing everything you normally have to trust in a hardware wallet: open 22nm silicon, a tiny bare-metal HAL, and Lean 4 + RISC-V Sail proofs.',
    url: 'https://share.thomas.md/verity-signer',
    type: 'article'
  }
}

export default function VeritySignerPage() {
  return (
    <article className="is-posts vs-article">
      <h1 className="title-display">Verity Signer</h1>
      <div className="report-subtitle">
        December 15, 2026 ·{' '}
        <a href={VERITY_SIGNER_URL} target="_blank" rel="noopener noreferrer">
          Th0rgal/verity-signer
        </a>{' '}
        ·{' '}
        <a href={LEAN_NATIVE_URL} target="_blank" rel="noopener noreferrer">
          Th0rgal/lean-native
        </a>{' '}
        ·{' '}
        <a href={YOUTUBE_WATCH_URL} target="_blank" rel="noopener noreferrer">
          Video
        </a>{' '}
        ·{' '}
        <a href="/verity-signer.md">Markdown</a>
      </div>

      <p>
        The challenge was to remove everything I would normally have to trust in a hardware wallet
        and see what is left. The pitch is that anyone can buy an open, physically inspectable chip
        (
        <a href={BAOCHIP_URL} target="_blank" rel="noopener noreferrer">
          Baochip-1x
        </a>{' '}
        on the{' '}
        <a
          href="https://crossbar-inc.com/pages/dabao-hackathon"
          target="_blank"
          rel="noopener noreferrer"
        >
          Dabao
        </a>{' '}
        board, inspectable through the backside under infrared light via{' '}
        <a
          href="https://www.bunniestudios.com/blog/2023/infra-red-in-situ-iris-inspection-of-silicon/"
          target="_blank"
          rel="noopener noreferrer"
        >
          IRIS
        </a>
        ), wire his own button and screen, flash{' '}
        <a href={VERITY_SIGNER_URL} target="_blank" rel="noopener noreferrer">
          <code>verity-signer</code>
        </a>{' '}
        with no OS, and review a formal proof that his key cannot be exfiltrated and that a
        signature only exists if he presses confirm.
      </p>

      <figure className="vs-video not-prose">
        <div className="vs-video-frame">
          <iframe
            src={YOUTUBE_EMBED_URL}
            title="Verity Signer physical demo on Baochip-1x"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      </figure>

      <p>
        The keygen, the post-quantum signer, the protocol state machine, and the two-slot
        power-loss journal are proven in Lean 4 to implement the official{' '}
        <a href={LEAN_SPHINCS_URL} target="_blank" rel="noopener noreferrer">
          <code>ethereum/lean-sphincs</code>
        </a>{' '}
        specification and not to leak the secret (after any run, every byte of the{' '}
        <code>64 KB</code> working buffer is wiped except for a valid signature derived from the
        secret when approved by the user).
      </p>

      <div className="vs-mermaid-wrap not-prose">
        <Mermaid chart={MERMAID_TRUST_STACK} />
        <div className="vs-mermaid-legend">
          <span>
            <i className="is-proved" /> Proved in Lean 4 + Sail
          </span>
          <span>
            <i className="is-audited" /> Human-reviewed C99/ASM
          </span>
          <span>
            <i className="is-silicon" /> Open silicon + IRIS
          </span>
        </div>
      </div>

      <p>
        The cool thing is that this formal verification doesn&apos;t use a model of the firmware
        that has to be trusted. Instead, the certified Lean 4 compiles through a custom backend (
        <a href={LEAN_NATIVE_URL} target="_blank" rel="noopener noreferrer">
          <code>lean-native</code>
        </a>
        , in a separate repo that is part of my submission for this hackathon) down to freestanding{' '}
        <code>RV32IMAC</code> (fixed buffers, no heap, no runtime, no OS). On top of that,
        machine-level proofs check lowered instructions and memory isolation (<code>PMP</code>/
        <code>PMA</code>) directly against the official RISC-V <code>Sail</code> model.
        <sup>
          <a href="#fn1">[1]</a>
        </sup>{' '}
        The non-proven remaining glue is a tiny bare-metal HAL handling reset/trap startup, polling
        USB CDC, <code>PC13</code>, ReRAM, and the <code>OneWayCounter</code>: <code>1,480</code>{' '}
        lines of C99 and RV32 assembly (plus <code>109</code> lines of headers), which can be
        reviewed by a human.
      </p>

      <p>
        It is also very fast, because signing runs on Baochip-1x&apos;s hardware{' '}
        <code>Keccak-f[1600]</code> engine (SCE), which took signing from <code>~7 minutes</code>{' '}
        in software on the <code>350 MHz</code> RISC-V CPU down to <code>11.5 seconds</code>, and{' '}
        <strong>5.84 seconds</strong> once we kept the sponge templates resident in the
        accelerator&apos;s registers.
      </p>

      <figure className="vs-latency not-prose" aria-label="Signing time on Baochip-1x: 427.6 s software RISC-V, 11.5 s hardware Keccak, 5.84 s resident hardware Keccak">
        <div className="vs-lat-row">
          <span className="vs-lat-lbl">Software RISC-V</span>
          <span className="vs-lat-track">
            <span className="vs-lat-bar is-sw" style={{ width: '100%' }} />
          </span>
          <span className="vs-lat-val">427.6 s</span>
        </div>
        <div className="vs-lat-row">
          <span className="vs-lat-lbl">Hardware Keccak</span>
          <span className="vs-lat-track">
            <span className="vs-lat-bar is-hw" style={{ width: '2.7%' }} />
          </span>
          <span className="vs-lat-val">11.5 s</span>
        </div>
        <div className="vs-lat-row is-best">
          <span className="vs-lat-lbl">Resident Keccak</span>
          <span className="vs-lat-track">
            <span className="vs-lat-bar is-res" style={{ width: '1.37%' }} />
          </span>
          <span className="vs-lat-val">5.84 s</span>
        </div>
      </figure>

      <p>
        Signing requires a physical press on <code>SW2</code> (<code>PC13</code>), which also
        air-gaps USB while the chip signs and wipes RAM. Every signature consumes a ticket from a
        strictly monotonic <code>340,000</code>-signature budget stored in the ReRAM journal plus{' '}
        <code>34</code> hardware one-way counters (the theorems are inspectable in{' '}
        <a href={`${VERITY_SIGNER_URL}/tree/main/Spec`} target="_blank" rel="noopener noreferrer">
          <code>Spec/</code>
        </a>
        ), so a power cut or a replayed host can&apos;t buy you a second signature. In theory we
        would also want to prove what is displayed on screen, but I didn&apos;t receive my
        connector to wire it to my refurbished Ledger Flex in time, so this is what I will build
        next when AliExpress delivers it.
      </p>

      <h2 className="section-heading">Inference spent</h2>

      <p>
        Across{' '}
        <a href={VERITY_SIGNER_URL} target="_blank" rel="noopener noreferrer">
          <code>verity-signer</code>
        </a>{' '}
        and{' '}
        <a href={LEAN_NATIVE_URL} target="_blank" rel="noopener noreferrer">
          <code>lean-native</code>
        </a>{' '}
        over four days (<code>Dec 12-15, 2026</code>), <code>{CAMPAIGN_SUMMARY.sessions}</code>{' '}
        agent sessions processed <strong>2.35 billion tokens</strong> on <code>dgx-spark</code> (
        <code>{CAMPAIGN_SUMMARY.cacheHitPct}%</code> cached prefix reads,{' '}
        <code>{CAMPAIGN_SUMMARY.uncachedM.toFixed(1)}M</code> new input,{' '}
        <code>{CAMPAIGN_SUMMARY.outputM.toFixed(1)}M</code> output; see{' '}
        <a
          href="https://thomas.md/posts/intelligence-refining-companies"
          target="_blank"
          rel="noopener noreferrer"
        >
          Intelligence Refining Companies
        </a>
        ).
        <sup>
          <a href="#fn2">[2]</a>
        </sup>{' '}
        <strong>87% (2.05B)</strong> went into formal proofs (<code>lean-native</code> RV32,{' '}
        <code>lean-sphincs</code>, and RISC-V <code>Sail</code>) and <code>6.6%</code> into
        adversarial reviews, while <strong>1.9% (45.4M)</strong> was enough to write and optimize
        the bare-metal HAL and <code>5.84 s</code> Keccak driver.
      </p>

      <VerityOrbResources />

      <section className="vs-footnotes" aria-label="Notes">
        <p id="fn1">
          <strong>[1]</strong> Admission/refusal, post-sign arena wiping, and the end-to-end
          randomizer <code>Keccak-256</code> execution (including the compiled 24-round
          permutation) are closed against unified <code>Sail</code> <code>RV32IMAC</code>;
          extending continuous combined-ELF <code>Sail</code> composition across the remaining{' '}
          <code>WOTS+</code> and <code>FORS</code> loops on the hardware-linked{' '}
          <code>sce_fast</code> image (which adds <code>545</code> net C lines whose templates are
          proven equivalent to software Keccak in Lean) is the next milestone.
        </p>
        <p id="fn2">
          <strong>[2]</strong> Aggregated from local <code>Codex</code>, <code>Antigravity</code>,{' '}
          <code>OpenCode</code>, and <code>Pi</code> logs on <code>dgx-spark</code> (
          <code>{CAMPAIGN_SUMMARY.totalTokens.toLocaleString()}</code> tokens across{' '}
          <code>{CAMPAIGN_SUMMARY.turns.toLocaleString()}</code> turns), excluding unrelated jobs
          on the same host.
        </p>
      </section>
    </article>
  )
}
