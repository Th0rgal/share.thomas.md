import type { Metadata } from 'next'
import LeanCodeBlock from './LeanCodeBlock'
import ZoomableMermaid from './ZoomableMermaid'
import {
  APP_FLOW_MERMAID,
  ASSUMPTIONS_TREE_MERMAID,
  COMMIT,
  DEPLOY_FLOW_MERMAID,
  REPO_URL,
  TITLE,
} from './content'

export const metadata: Metadata = {
  title: TITLE,
  description:
    'Revue de la verification formelle en Lean 4 de l infrastructure Lattiqa : import Terraform, snapshot canonique, specification 1A/1B, hypotheses et preuves.',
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
        {' · '}ci_verified · 41 shards · zero_sorry · zero_native_decide ·{' '}
        <a href="/lattiqa_infra_formal.md">.md</a>
      </div>

      <p>
        On prouve en Lean 4 deux proprietes sur les 3 clusters EKS de production (
        <code>lattiqa-tools</code>, <code>lattiqa-prod-eu</code>, <code>lattiqa-prod-us</code>) :
        <strong> 1A (Surete)</strong>, aucun utilisateur GitHub seul ne peut deployer en prod ;
        <strong> 1B (Vivacite)</strong>, tout duo distinct parmi <code>alice</code>,{' '}
        <code>bob</code>, <code>carol</code> peut deployer sur chaque cluster. Le coeur auditable
        (<a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Model.lean`}>Model.lean</a> +{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a>)
        fait 150 lignes : un graphe oriente de <code>Principal</code> relies par des{' '}
        <code>Rule</code> protegees par des <code>Guard</code> (<code>iamAllow</code>,{' '}
        <code>sigQuorum</code>, <code>quorum</code>).
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">1. Modele : import Terraform, patch et snapshot</h2>
      <p>
        <strong>Import depuis Terraform :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}>TfLoader.lean</a> parse
        la sortie evaluee <code>terraform show -json</code> en mode <em>fail-closed</em> (rejette{' '}
        <code>NotResource</code>, <code>NotPrincipal</code>, operateurs <code>Condition</code>{' '}
        inconnus et champs malformes) et filtre chaque statement IAM par son <code>Principal</code>{' '}
        exact. Les gates GitHub et le flow applicatif sont importes par{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/GhLoader.lean`}>GhLoader.lean</a> et{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/DeliveryLoader.lean`}>
          DeliveryLoader.lean
        </a>{' '}
        (rafraichissables via{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>scripts/pull-sources.sh</a>).
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/TfLoader.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}
        code={`def parseTfShowJson (raw : String) : Except String (List TfResource) := ...
def parseIamStatementsStrict (j : Json) : Except String (List ParsedIamStatement) := ...

/-- Filtre chaque statement IAM par son Principal exact (zero fuite Allow/Deny). -/
def scopePolicyByPrincipal (pstmts : List ParsedIamStatement)
    (pred : ParsedIamStatement → Bool) : IamPolicy :=
  { statements := (pstmts.filter fun ps => pred ps || ps.awsPrincipals.contains "*").map (·.stmt) }

def lowerTfResources (resources : List TfResource) (prodClusters : List String)
    (workflows : List OidcWorkflowSpec) (irsaSAs : List ...) : Except String InfraSystem := ...`}
      />

      <p>
        <strong>Partie declaree / patchee :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean`}>LattiqaInfra.lean</a>{' '}
        ne declare que la politique 2/3 (<code>prodQuorumPolicy</code>), les claims OIDC de test et
        le patch <code>applyDeployQuorumPatch</code> qui remplace l&apos;acces 1/1{' '}
        <code>b0l0k</code> par le hook cryptographique <code>argocd-infra-quorum-hook</code> dans{' '}
        <code>lattiqa-tools</code>.
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/LattiqaInfra.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean#L118-L130`}
        code={`def applyDeployQuorumPatch (policy : QuorumPolicy) (base : InfraSystem) : InfraSystem :=
  let cleanedRules := base.rules.filter fun r =>
    !(r.src == .ghUser "b0l0k" && r.dst == infraApplyWf)
  let quorumRules :=
    policy.authorizedKeys.map (fun u =>
      unconditionalEdge .gh "submit signed tfplan (untrusted GH)" (.ghUser u) infraQuorumHook) ++
    [ sigQuorumEdge "verify 2/3 tfplan sigs (Argo/cluster hook)"
        infraQuorumHook infraApplyWf policy tfPlanDigest ]
  { prodClusters := base.prodClusters, rules := cleanedRules ++ quorumRules }`}
      />

      <p>
        <strong>Compilation en snapshot :</strong> comme <code>Lean.Json.parse</code> est{' '}
        <code>partial</code>, <code>lake exe lattiqa-verify --emit-snapshot</code> execute les
        loaders JSON et genere un unique fichier declaratif avec les SHA-256 des sources :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean`}>
          LoadedSnapshot.lean
        </a>{' '}
        (plus la vue tabulaire{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
        Les preuves portent directement dessus, et <code>--check-snapshot</code> echoue au moindre
        octet de divergence entre les JSON et le snapshot.
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">2. Visualisation du modele</h2>
      <p>
        Cliquer sur un diagramme l&apos;ouvre en plein ecran avec zoom (molette ou <code>+</code>/
        <code>-</code>) et deplacement. Les fleches doubles vertes montrent un chemin temoin valide
        en quorum 2/3.
      </p>

      <ZoomableMermaid
        caption="Flow de Deploiement (Infra, cible 2/3, focus de la preuve)"
        chart={DEPLOY_FLOW_MERMAID}
      />

      <ZoomableMermaid
        caption="Flow Applicatif (lattiqa-delivery, graphe separe)"
        chart={APP_FLOW_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">3. Specification cible</h2>
      <p>
        La spec tient en 21 lignes dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a> ;
        le verificateur de signatures 2/3 est isole dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/QuorumVerifier/SignatureQuorum.lean`}>
          QuorumVerifier/SignatureQuorum.lean
        </a>
        .
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/Invariants.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}
        code={`def ReachesProdDeploy (sys : InfraSystem) (actors : List String) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

/-- 1A (Surete) : aucun utilisateur GitHub seul ne peut deployer en prod. -/
def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : String, ¬ ReachesProdDeploy sys [u]

/-- 1B (Vivacite) : tout quorum de k operateurs distincts atteint chaque cluster prod. -/
def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : List String) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : List String,
    (∀ u ∈ actors, u ∈ ops) → actors.Nodup → actors.length ≥ k →
    Reachable sys actors (.prodCluster c)`}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">4. Hypotheses de confiance et arbre compile</h2>
      <p>
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean`}>Assumptions.lean</a>{' '}
        regroupe 5 couches imbriquees dans <code>DeploymentFlowTrust</code>, toutes effectivement
        consommees par <code>realWorld_deployment_safe</code> :
      </p>
      <ol>
        <li>
          <strong>Cryptographie</strong> (<code>sigUnforgeable</code>) : un acteur seul ne peut
          forger la signature d&apos;un autre (satisfiabilite prouvee par{' '}
          <code>cryptoTrust_satisfiable</code>).
        </li>
        <li>
          <strong>Hook Argo / Cluster</strong> (<code>hookEnforcesSigQuorum</code>) : la
          verification 2/3 tourne dans le hook cluster (<code>lattiqa-tools</code>), jamais dans
          GitHub Actions.
        </li>
        <li>
          <strong>AWS &amp; EKS</strong> : <code>awsEnforcesIamAndRbac</code> (STS/IAM/EKS
          appliquent le modele) + <code>noAwsOutOfBandBypass</code> (<em>temporaire</em> : aucun
          contournement Console/API AWS en attendant l&apos;import des policies Cedar depuis
          Terraform).
        </li>
        <li>
          <strong>Isolation applicative</strong> (<code>appCannotSubstituteInfra</code>) :
          l&apos;application deployee (<code>lattiqa-delivery</code>) ne peut pas modifier
          l&apos;infra AWS/EKS.
        </li>
        <li>
          <strong>Import Terraform</strong> (<code>tfAndLoaderSound</code>) :{' '}
          <code>terraform show -json</code> et <code>TfLoader</code> capturent tous les chemins
          IAM/EKS reels.
        </li>
      </ol>
      <p>
        L&apos;arbre ci-dessous est compile automatiquement depuis la structure Lean{' '}
        <code>lattiqaAssumptionTree</code> (miroir 1-pour-1 de <code>DeploymentFlowTrust</code>)
        via <code>toMermaid</code> :
      </p>

      <ZoomableMermaid
        caption="Arbre des hypotheses de confiance (compile depuis Assumptions.lean)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">5. La preuve en Lean 4</h2>
      <p>
        Dans <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean`}>Proofs.lean</a> :
        <strong> 1A</strong> repose sur le theoreme de coupe <code>inv1A_of_cutSet</code> applique a{' '}
        <code>preQuorumZone</code> (toute arete sortante exige un <code>sigQuorum &ge; 2</code>) ;
        <strong> 1B</strong> compose <code>sigQuorum_passes_of_subset_nodup</code> et{' '}
        <code>canReachActorFree_sound</code> sur les 3 clusters sans aucun litteral IAM code en
        dur ; la non-vacuite est prouvee par l&apos;attaque <code>b0l0k</code> sur la baseline et 6
        mutants dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Mutants.lean`}>Mutants.lean</a>.
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/Proofs.lean & Assumptions.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean#L172-L215`}
        code={`-- Baseline actuelle (JSON) : viole 1A via b0l0k
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hreach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") 5 (.ghUser "b0l0k")
      (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hreach⟩

-- Cible patchee (JSON) : satisfait 1A (coupe au hook cluster)
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

-- Cible patchee : satisfait 1B sur les 3 clusters (tools, prod-eu, prod-us)
theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  ...
  rcases hc' with rfl | rfl | rfl
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-tools") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-eu") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-us") 4 infraApplyWf hwf (by decide)

-- Pont vers le monde reel : consomme les 5 couches de DeploymentFlowTrust
theorem realWorld_deployment_safe
    (hTrust : DeploymentFlowTrust sys verifySig producedBy keyOf policy releaseDigest
                hookGatedDeploy pipelineDeploy awsModelDeploy awsConsoleOrApiBypass appInfraSubstitution)
    (hThresh : policy.threshold ≥ 2) (hInv1A : Inv1A_NoSingleUserProdDeploy sys) :
    ∀ u : String,
      ¬ (hookGatedDeploy [u] ∨ pipelineDeploy [u] ∨ awsConsoleOrApiBypass [u] ∨ appInfraSubstitution [u]) := by
  intro u hreal
  rcases hreal with hhook | hpipe | hcedar | happ
  · exact realWorld_hook_safe hTrust hThresh u hhook
  · exact hInv1A u (hTrust.awsControl.awsEnforcesIamAndRbac [u] (hTrust.extractor.tfAndLoaderSound [u] hpipe))
  · exact hTrust.awsControl.noAwsOutOfBandBypass u hcedar
  · exact hTrust.appIsolation.appCannotSubstituteInfra u happ`}
      />
    </article>
  )
}
