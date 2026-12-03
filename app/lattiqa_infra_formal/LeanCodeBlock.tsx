'use client'

import React, { useState } from 'react'

const LEAN_KEYWORDS = new Set([
  'import', 'namespace', 'end', 'open', 'def', 'partial', 'theorem', 'lemma',
  'private', 'protected', 'let', 'in', 'do', 'if', 'then', 'else', 'for',
  'match', 'with', 'by', 'return', 'throw', 'fun', 'where', 'structure',
  'inductive', 'instance', 'deriving', 'pure', 'intro', 'have', 'exact',
  'refine', 'cases', 'rcases', 'simp', 'decide', 'omega', 'rw', 'apply',
])

const LEAN_TYPES = new Set([
  'Prop', 'Bool', 'Nat', 'String', 'List', 'Option', 'Except', 'Json',
  'InfraSystem', 'Principal', 'Rule', 'Guard', 'IamPolicy', 'IamStatement',
  'IamCondition', 'TfResource', 'ParsedIamStatement', 'OidcWorkflowSpec',
  'QuorumPolicy', 'ArtifactDigest', 'PubKey', 'SignedAttestation',
  'DeliveryAppSpec', 'DeploymentFlowTrust', 'CryptoTrust', 'VerifierHookTrust',
  'AwsControlPlaneTrust', 'AppIsolationTrust', 'ExtractorTrust', 'AssumptionNode',
  'Reachable', 'ReachesProdDeploy', 'Inv1A_NoSingleUserProdDeploy',
  'Inv1B_QuorumCanProdDeploy', 'true', 'false', 'some', 'none', 'rfl',
])

function highlightLeanLine(line: string): React.ReactNode[] {
  let codePart = line
  let commentPart = ''

  const docStart = line.indexOf('/--')
  const lineCmt = line.indexOf('--')
  if (docStart !== -1 && (lineCmt === -1 || docStart <= lineCmt)) {
    codePart = line.slice(0, docStart)
    commentPart = line.slice(docStart)
  } else if (lineCmt !== -1) {
    codePart = line.slice(0, lineCmt)
    commentPart = line.slice(lineCmt)
  }

  const tokenPattern =
    /("(?:[^"\\]|\\.)*"|\b\d+\b|\b[A-Za-z_][A-Za-z0-9_']*\b|:=|==|!=|<=|>=|≤|≥|→|->|∀|∃|¬|∧|∨|∈|⟨|⟩|\|\||&&|\+\+|\.[A-Za-z_][A-Za-z0-9_']*)/g

  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenPattern.exec(codePart)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(codePart.slice(lastIndex, match.index))
    }
    const tok = match[0]
    const key = `${match.index}-${tok}`

    if (tok.startsWith('"')) {
      nodes.push(<span key={key} className="tok-str">{tok}</span>)
    } else if (/^\d+$/.test(tok)) {
      nodes.push(<span key={key} className="tok-num">{tok}</span>)
    } else if (/^(:=|==|!=|<=|>=|≤|≥|→|->|∀|∃|¬|∧|∨|∈|⟨|⟩|\|\||&&|\+\+)$/.test(tok)) {
      nodes.push(<span key={key} className="tok-op">{tok}</span>)
    } else if (tok.startsWith('.')) {
      nodes.push(<span key={key} className="tok-fn">{tok}</span>)
    } else if (LEAN_KEYWORDS.has(tok)) {
      nodes.push(<span key={key} className="tok-kw">{tok}</span>)
    } else if (LEAN_TYPES.has(tok)) {
      nodes.push(<span key={key} className="tok-type">{tok}</span>)
    } else {
      nodes.push(tok)
    }

    lastIndex = match.index + tok.length
  }

  if (lastIndex < codePart.length) {
    nodes.push(codePart.slice(lastIndex))
  }
  if (commentPart) {
    nodes.push(<span key="cmt" className="tok-cmt">{commentPart}</span>)
  }
  return nodes
}

export default function LeanCodeBlock({
  title,
  href,
  code,
}: {
  title: string
  href?: string
  code: string
}) {
  const [copied, setCopied] = useState(false)
  const lines = code.trimEnd().split('\n')

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(code.trimEnd())
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="code-block-wrap not-prose">
      <div className="code-block-header">
        <span>
          {href ? (
            <a href={href} className="code-header-link" target="_blank" rel="noreferrer">
              {title}
            </a>
          ) : (
            title
          )}
        </span>
        <button type="button" className="code-copy-btn" onClick={onCopy}>
          {copied ? 'Copie' : 'Lean 4 · Copier'}
        </button>
      </div>
      <pre className="code-snippet">
        <code>
          {lines.map((line, i) => (
            <React.Fragment key={i}>
              {highlightLeanLine(line)}
              {i < lines.length - 1 ? '\n' : ''}
            </React.Fragment>
          ))}
        </code>
      </pre>
    </div>
  )
}
