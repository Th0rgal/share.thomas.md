import type { Metadata } from 'next'
import LeanCodeBlock from './LeanCodeBlock'
import ZoomableMermaid from './ZoomableMermaid'
import {
  ASSUMPTIONS_TREE_MERMAID,
  COMMIT,
  DEPLOY_FLOW_MERMAID,
  REPO_URL,
  TITLE,
} from './content'

export const metadata: Metadata = {
  title: TITLE,
  description:
    "Vérification en Lean 4 du déploiement Terraform Lattiqa : import Terraform, snapshot, signatures 2/3 dans infra-apply.yml, hypothèses et preuves.",
  alternates: {
    canonical: 'https://share.thomas.md/lattiqa_infra_formal',
  },
  robots: { index: false },
}

export default function LattiqaInfraFormalPage() {
  return (
    <article className="is-posts">
      <h1 className="title-display">{TITLE}</h1>
      <div className="report-subtitle">
        <a href={`${REPO_URL}/tree/${COMMIT}`}>Th0rgal/lattiqa-infra-formal@{COMMIT}</a>
        {' · '}41 preuves vérifiées (turbo-lean) · 0 sorry ·{' '}
        <a href="/lattiqa_infra_formal.md">.md</a>
      </div>

      <p>
        Dans <code>Lattiqa/lattiqa-infra</code>, le <strong>déploiement Terraform</strong>{' '}
        (<code>infra-plan.yml</code> puis <code>infra-apply.yml</code> sur GitHub Actions, sans
        ArgoCD) est distinct du <strong>déploiement client</strong> (<code>lattiqa-delivery</code>{' '}
        avec Kargo et ArgoCD). On vérifie ici deux règles sur le déploiement Terraform des 3
        clusters de prod (<code>lattiqa-tools</code>, <code>lattiqa-prod-eu</code>,{' '}
        <code>lattiqa-prod-us</code>) :
      </p>
      <ul>
        <li>
          <strong>Règle 1A :</strong> un utilisateur GitHub seul ne peut pas déployer en prod.
        </li>
        <li>
          <strong>Règle 1B :</strong> 2 opérateurs sur 3 (<code>alice</code>, <code>bob</code>,{' '}
          <code>carol</code>) peuvent déployer sur les 3 clusters.
        </li>
      </ul>

      <p>
        <strong>Flow concret des signatures (A, B, C) :</strong> (1) <code>Infra · Plan</code>{' '}
        produit le plan Terraform sauvegardé et son reçu <code>plan.json</code> (<code>stack</code>,{' '}
        <code>revision</code>, <code>runId</code>, <code>planSha256</code>) — signer ce reçu évite
        le rejeu entre stacks ou runs et lie l&apos;approbation au diff AWS exact, pas seulement au
        commit Git ; (2) 2 opérateurs parmi <code>alice</code>, <code>bob</code>, <code>carol</code>{' '}
        signent localement ce reçu via <code>ssh-keygen -Y sign -n lattiqa-tfplan</code> ; (3) un
        opérateur passe <code>sig_1</code> et <code>sig_2</code> en{' '}
        <strong>inputs <code>workflow_dispatch</code></strong> de <code>infra-apply.yml</code>, qui
        exécute le binaire compilé{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/QuorumVerifier.lean`}>
          InfraSpec/QuorumVerifier.lean
        </a>{' '}
        (clés publiques stockées dans <code>config/quorum-pubkeys.json</code> sur <code>main</code>)
        avant d&apos;assumer le rôle AWS OIDC.
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">1. Construction du modèle</h2>
      <p>
        Le dépôt sépare la librairie réutilisable{' '}
        <a href={`${REPO_URL}/tree/${COMMIT}/InfraSpec`}>
          <code>InfraSpec/</code>
        </a>{' '}
        (moteur générique{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Model.lean`}>Model.lean</a>, 129 lignes,
        loaders et preuves de coupe) du threat model propre à Lattiqa{' '}
        <a href={`${REPO_URL}/tree/${COMMIT}/Lattiqa`}>
          <code>Lattiqa/</code>
        </a>
        . Le graphe est assemblé depuis 3 sources :
      </p>
      <ol>
        <li>
          <strong>Terraform</strong> (<code>terraform show -json</code>) :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/TfLoader.lean`}>TfLoader.lean</a>{' '}
          importe les rôles IAM, trusts OIDC, accès EKS et RoleBindings Kubernetes (bloque sur
          tout champ IAM non géré comme <code>NotResource</code> ou condition inconnue).
        </li>
        <li>
          <strong>GitHub</strong> (<code>gh-gates-current.json</code>) :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/GhLoader.lean`}>GhLoader.lean</a>{' '}
          importe qui peut lancer <code>infra-apply-run.yml</code> (rafraîchi via{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>pull-sources.sh</a>).
        </li>
        <li>
          <strong>Patch cible 2/3</strong> (
          <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Config.lean`}>Lattiqa/Config.lean</a>
          ) : <code>applyDeployQuorumPatch</code> retire l&apos;accès 1/1 de <code>b0l0k</code> et
          insère la vérification des 2/3 signatures avant <code>infra-apply-run.yml</code>.
        </li>
      </ol>

      <LeanCodeBlock
        title="Lattiqa/Config.lean"
        href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Config.lean#L59-L63`}
        code={`def applyDeployQuorumPatch (policy : QuorumPolicy) (base : InfraSystem) : InfraSystem :=
  base
    |>.removeEdge (.ghUser "b0l0k") infraApplyWf
    |>.requireSigQuorum policy tfPlanDigest ghQuorumVerifier infraApplyWf`}
      />

      <p>
        <code>turbo-lean build</code> puis <code>.lake/build/bin/lattiqa-verify --emit-snapshot</code>{' '}
        compilent ces sources dans un unique snapshot vérifié en CI par{' '}
        <code>--check-snapshot</code> :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/LoadedSnapshot.lean`}>
          Lattiqa/LoadedSnapshot.lean
        </a>{' '}
        (vue tableau :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
        Voici le graphe généré directement depuis ce snapshot (cliquer pour zoomer ;{' '}
        <strong>en vert : la barrière 2/3 obligatoire</strong>, vérifiée dans{' '}
        <code>infra-apply.yml</code> avant OIDC) :
      </p>

      <ZoomableMermaid
        caption="Modèle chargé — Déploiement Terraform"
        legend="barrière 2/3 obligatoire"
        chart={DEPLOY_FLOW_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">2. Spécification cible</h2>
      <p>
        Les deux règles dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Invariants.lean`}>InfraSpec/Invariants.lean</a>{' '}
        (21 lignes) :
      </p>

      <LeanCodeBlock
        title="InfraSpec/Invariants.lean"
        href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Invariants.lean`}
        code={`def ReachesProdDeploy (sys : InfraSystem) (actors : List String) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

-- 1A : un utilisateur seul ne peut pas déployer en prod
def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : String, ¬ ReachesProdDeploy sys [u]

-- 1B : k opérateurs distincts peuvent déployer sur tous les clusters de prod
def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : List String) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : List String,
    (∀ u ∈ actors, u ∈ ops) → actors.Nodup → actors.length ≥ k →
    Reachable sys actors (.prodCluster c)`}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">3. Hypothèses</h2>
      <p>
        Toutes les hypothèses (6 feuilles, dont <code>pubKeysAuthentic</code> sur le registre{' '}
        <code>quorum-pubkeys.json</code>) sont déclarées dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean`}>
          InfraSpec/Assumptions.lean
        </a>{' '}
        (arbre instancié dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/AssumptionsTree.lean`}>
          Lattiqa/AssumptionsTree.lean
        </a>
        ) et utilisées par le théorème final <code>loaded_deployFlow_target_realWorld_safe</code>.{' '}
        <code>noAwsOutOfBandBypass</code> est temporaire en attendant l&apos;import des policies
        Cedar depuis Terraform.
      </p>

      <ZoomableMermaid
        caption="Arbre des hypothèses (compilé depuis Assumptions.lean)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">4. La preuve en Lean 4</h2>
      <p>
        Dans <a href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Proofs.lean`}>Lattiqa/Proofs.lean</a> :
      </p>
      <ul>
        <li>
          <strong>Avant patch :</strong> <code>b0l0k</code> seul atteint{' '}
          <code>lattiqa-prod-eu</code> (1A cassée sur l&apos;infra actuelle).
        </li>
        <li>
          <strong>Après patch (1A) :</strong> toute flèche sortant de <code>preQuorumZone</code>{' '}
          exige au moins 2 signatures, donc un utilisateur seul reste bloqué.
        </li>
        <li>
          <strong>Après patch (1B) :</strong> 2 opérateurs distincts passent la vérification et
          atteignent chacun des 3 clusters via les policies IAM + EKS chargées du JSON.
        </li>
      </ul>

      <LeanCodeBlock
        title="Lattiqa/Proofs.lean"
        href={`${REPO_URL}/blob/${COMMIT}/Lattiqa/Proofs.lean`}
        code={`-- 1. Infra actuelle : b0l0k seul atteint lattiqa-prod-eu (1A cassée)
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hReach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound _ _ _ 5 (.ghUser "b0l0k") (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hReach⟩

-- 2. Infra patchée : aucun utilisateur seul ne passe la vérif 2/3 (1A prouvée)
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

-- 3. Infra patchée : tout duo autorisé atteint les 3 clusters (1B prouvée)
theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  refine ⟨by decide, by decide, by decide, ?_⟩
  intro cluster hCluster actors hAllowed hDistinct hQuorum
  cases actors with
  | nil => simp at hQuorum
  | cons user rest =>
      have hWf := quorum_reaches_infraApplyWf user rest hAllowed hDistinct hQuorum
      have hCases : cluster = "lattiqa-tools" ∨ cluster = "lattiqa-prod-eu" ∨ cluster = "lattiqa-prod-us" := ...
      rcases hCases with rfl | rfl | rfl <;>
        exact canReachActorFree_sound _ _ _ 4 infraApplyWf hWf (by decide)

-- 4. Corollaire final : relie 1A aux 6 feuilles de DeploymentFlowTrust
theorem loaded_deployFlow_target_realWorld_safe
    (hTrust : DeploymentFlowTrust loadedDeployFlowTarget verifySig producedBy controls keyOf
                prodQuorumPolicy tfPlanDigest ghActionGatedApply pipelineDeploy
                awsModelDeploy awsConsoleOrApiBypass appInfraSubstitution) :
    ∀ u : String,
      ¬ (ghActionGatedApply [u] ∨ pipelineDeploy [u] ∨ awsConsoleOrApiBypass [u] ∨ appInfraSubstitution [u]) :=
  realWorld_deployment_safe hTrust (by decide) loaded_deployFlow_target_satisfies_1A`}
      />
    </article>
  )
}
