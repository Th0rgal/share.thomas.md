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
    "Vérification en Lean 4 du déploiement Terraform Lattiqa : import Terraform, snapshot, règles 2/3 dans GitHub Actions, hypothèses et preuves.",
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
        {' · '}42 preuves vérifiées · 0 sorry ·{' '}
        <a href="/lattiqa_infra_formal.md">.md</a>
      </div>

      <p>
        Dans <code>Lattiqa/lattiqa-infra</code>, le <strong>déploiement Terraform</strong>{' '}
        (<code>infra-plan.yml</code> puis <code>infra-apply-run.yml</code> sur GitHub Actions, sans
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
        La GitHub Action <code>infra-apply-run.yml</code> exécute le binaire compilé de{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/QuorumVerifier/SignatureQuorum.lean`}>
          SignatureQuorum.lean
        </a>{' '}
        pour vérifier 2/3 signatures sur le SHA-256 du <code>tfplan</code> avant{' '}
        <code>terraform apply</code>.
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">1. Construction du modèle</h2>
      <p>
        Le modèle (
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Model.lean`}>Model.lean</a>, 129 lignes)
        est un graphe de permissions assemblé à partir de 3 sources :
      </p>
      <ol>
        <li>
          <strong>Terraform</strong> (<code>terraform show -json</code>) :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}>TfLoader.lean</a>{' '}
          importe les rôles IAM, trusts OIDC, accès EKS et RoleBindings Kubernetes (bloque sur
          tout champ IAM non géré comme <code>NotResource</code> ou condition inconnue).
        </li>
        <li>
          <strong>GitHub</strong> (<code>gh-gates-current.json</code>) :{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/GhLoader.lean`}>GhLoader.lean</a>{' '}
          importe qui peut lancer <code>infra-apply-run.yml</code> (rafraîchi via{' '}
          <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>pull-sources.sh</a>).
        </li>
        <li>
          <strong>Patch cible 2/3</strong> (
          <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean`}>LattiqaInfra.lean</a>
          ) : <code>applyDeployQuorumPatch</code> retire l&apos;accès 1/1 de <code>b0l0k</code> et
          insère la vérification des 2/3 signatures dans <code>infra-apply-run.yml</code>.
        </li>
      </ol>

      <LeanCodeBlock
        title="LattiqaFormal/LattiqaInfra.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean#L120-L130`}
        code={`def applyDeployQuorumPatch (policy : QuorumPolicy) (base : InfraSystem) : InfraSystem :=
  let cleanedRules := base.rules.filter fun r =>
    !(r.src == .ghUser "b0l0k" && r.dst == infraApplyWf)
  let quorumRules :=
    policy.authorizedKeys.map (fun u =>
      unconditionalEdge .gh "submit signed tfplan SHA-256" (.ghUser u) ghQuorumVerifier) ++
    [ sigQuorumEdge s!"verify {policy.threshold}/{policy.authorizedKeys.length} tfplan sigs (GH Action / Lean4)"
        ghQuorumVerifier infraApplyWf policy tfPlanDigest ]
  { prodClusters := base.prodClusters, rules := cleanedRules ++ quorumRules }`}
      />

      <p>
        La commande <code>lake exe lattiqa-verify --emit-snapshot</code> compile ces sources dans un
        seul snapshot Lean vérifié en CI par <code>--check-snapshot</code> :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean`}>
          LoadedSnapshot.lean
        </a>{' '}
        (vue tableau :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
        Voici le graphe généré directement depuis ce snapshot (cliquer pour zoomer ; en vert, un
        chemin de déploiement valide à 2 sur 3) :
      </p>

      <ZoomableMermaid
        caption="Modèle chargé — Déploiement Terraform (cible 2/3)"
        chart={DEPLOY_FLOW_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">2. Spécification cible</h2>
      <p>
        Les deux règles dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a>{' '}
        (21 lignes) :
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/Invariants.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}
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
        Toutes les hypothèses sont déclarées dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean`}>Assumptions.lean</a>{' '}
        et utilisées par le théorème final <code>realWorld_deployment_safe</code>. L&apos;arbre
        ci-dessous est compilé directement depuis ce fichier (cliquer pour zoomer).{' '}
        <code>noAwsOutOfBandBypass</code> est temporaire : elle sera remplacée par l&apos;import
        des policies Cedar dans Terraform.
      </p>

      <ZoomableMermaid
        caption="Arbre des hypothèses (compilé depuis Assumptions.lean)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">4. La preuve en Lean 4</h2>
      <p>
        Dans <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean`}>Proofs.lean</a> :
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
        title="LattiqaFormal/Proofs.lean & Assumptions.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean#L188-L246`}
        code={`-- 1. Infra actuelle : b0l0k seul peut déployer en prod (1A cassée)
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hreach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") 5 (.ghUser "b0l0k")
      (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hreach⟩

-- 2. Infra patchée : aucun utilisateur seul ne passe la vérif 2/3 (1A prouvée)
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

-- 3. Infra patchée : 2/3 opérateurs atteignent les 3 clusters (1B prouvée)
theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  ...
  rcases hc' with rfl | rfl | rfl
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-tools") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-eu") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-us") 4 infraApplyWf hwf (by decide)

-- 4. Lien avec le monde réel : utilise les 5 hypothèses de DeploymentFlowTrust
theorem realWorld_deployment_safe
    (hTrust : DeploymentFlowTrust sys verifySig producedBy keyOf policy tfPlanDigest
                ghActionGatedApply pipelineDeploy awsModelDeploy awsConsoleOrApiBypass appInfraSubstitution)
    (hThresh : policy.threshold ≥ 2) (hInv1A : Inv1A_NoSingleUserProdDeploy sys) :
    ∀ u : String,
      ¬ (ghActionGatedApply [u] ∨ pipelineDeploy [u] ∨ awsConsoleOrApiBypass [u] ∨ appInfraSubstitution [u]) := by
  intro u hreal
  rcases hreal with hgh | hpipe | hcedar | happ
  · exact realWorld_ghAction_safe hTrust hThresh u hgh
  · exact hInv1A u (hTrust.awsControl.awsEnforcesIamAndRbac [u] (hTrust.extractor.tfAndLoaderSound [u] hpipe))
  · exact hTrust.awsControl.noAwsOutOfBandBypass u hcedar
  · exact hTrust.appIsolation.appCannotSubstituteInfra u happ`}
      />
    </article>
  )
}
