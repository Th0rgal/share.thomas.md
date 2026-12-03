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
    'Verification en Lean 4 de l infrastructure Lattiqa : import Terraform, snapshot, regles 2/3, hypotheses et preuves.',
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
        {' · '}41 preuves verifiees · 0 sorry ·{' '}
        <a href="/lattiqa_infra_formal.md">.md</a>
      </div>

      <p>
        On verifie deux regles sur les 3 clusters EKS de prod (<code>lattiqa-tools</code>,{' '}
        <code>lattiqa-prod-eu</code>, <code>lattiqa-prod-us</code>) :
      </p>
      <ul>
        <li>
          <strong>Regle 1A :</strong> un utilisateur GitHub seul ne peut pas deployer en prod.
        </li>
        <li>
          <strong>Regle 1B :</strong> 2 operateurs sur 3 (<code>alice</code>, <code>bob</code>,{' '}
          <code>carol</code>) peuvent deployer sur les 3 clusters.
        </li>
      </ul>
      <p>
        Le modele (
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Model.lean`}>Model.lean</a> +{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a>,
        150 lignes) est un simple graphe : des noeuds (utilisateurs, workflows, roles IAM, groupes
        K8s, clusters) relies par des transitions protegees par une condition (policy IAM ou
        signatures 2/3).
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">1. Modele et import Terraform</h2>
      <p>
        <strong>Import automatique :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}>TfLoader.lean</a> lit la
        sortie JSON de <code>terraform show -json</code>. Si une policy IAM contient un champ non
        gere (<code>NotResource</code>, <code>NotPrincipal</code>, condition inconnue ou JSON
        invalide), le loader bloque au lieu d&apos;ignorer. Chaque regle IAM est filtree sur son{' '}
        <code>Principal</code> exact. Les acces GitHub et le flow applicatif sont lus par{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/GhLoader.lean`}>GhLoader.lean</a> et{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/DeliveryLoader.lean`}>
          DeliveryLoader.lean
        </a>
        , mis a jour via{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/scripts/pull-sources.sh`}>scripts/pull-sources.sh</a>.
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/TfLoader.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean`}
        code={`def parseTfShowJson (raw : String) : Except String (List TfResource) := ...
def parseIamStatementsStrict (j : Json) : Except String (List ParsedIamStatement) := ...

-- Garde uniquement les regles IAM qui s'appliquent a ce Principal exact
def scopePolicyByPrincipal (pstmts : List ParsedIamStatement)
    (pred : ParsedIamStatement → Bool) : IamPolicy :=
  { statements := (pstmts.filter fun ps => pred ps || ps.awsPrincipals.contains "*").map (·.stmt) }

def lowerTfResources (resources : List TfResource) (prodClusters : List String)
    (workflows : List OidcWorkflowSpec) (irsaSAs : List ...) : Except String InfraSystem := ...`}
      />

      <p>
        <strong>Partie ecrite a la main :</strong>{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean`}>LattiqaInfra.lean</a>{' '}
        definit les 3 operateurs, les claims OIDC de test, et la fonction{' '}
        <code>applyDeployQuorumPatch</code> qui retire l&apos;acces direct de <code>b0l0k</code>{' '}
        pour passer par le hook <code>argocd-infra-quorum-hook</code> (2/3 signatures) dans{' '}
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
        <strong>Generation du snapshot :</strong> Lean ne peut pas executer{' '}
        <code>Json.parse</code> directement dans une preuve. A la place,{' '}
        <code>lake exe lattiqa-verify --emit-snapshot</code> lit les JSON et genere un seul fichier
        Lean contenant toutes les transitions chargees et le SHA-256 des sources :{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean`}>
          LoadedSnapshot.lean
        </a>{' '}
        (plus la liste complete en tableau dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md`}>LOADED_MODEL_REVIEW.md</a>).
        En CI, <code>--check-snapshot</code> verifie que ce fichier correspond exactement aux JSON.
      </p>

      <hr className="qr-divider" />

      <h2 className="section-heading">2. Diagrammes du modele</h2>
      <p>
        Cliquer sur un diagramme pour l&apos;ouvrir en plein ecran et zoomer. Les fleches vertes
        montrent un exemple de deploiement autorise a 2 sur 3.
      </p>

      <ZoomableMermaid
        caption="Flow de deploiement (Infra, cible 2/3)"
        chart={DEPLOY_FLOW_MERMAID}
      />

      <ZoomableMermaid
        caption="Flow applicatif (lattiqa-delivery, graphe separe)"
        chart={APP_FLOW_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">3. Specification cible</h2>
      <p>
        Les deux regles dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}>Invariants.lean</a>{' '}
        (la verification des signatures 2/3 est separee dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/QuorumVerifier/SignatureQuorum.lean`}>
          SignatureQuorum.lean
        </a>
        ) :
      </p>

      <LeanCodeBlock
        title="LattiqaFormal/Invariants.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Invariants.lean`}
        code={`def ReachesProdDeploy (sys : InfraSystem) (actors : List String) : Prop :=
  ∃ c ∈ sys.prodClusters, Reachable sys actors (.prodCluster c)

-- 1A : un utilisateur seul ne peut pas deployer en prod
def Inv1A_NoSingleUserProdDeploy (sys : InfraSystem) : Prop :=
  ∀ u : String, ¬ ReachesProdDeploy sys [u]

-- 1B : k operateurs distincts peuvent deployer sur tous les clusters de prod
def Inv1B_QuorumCanProdDeploy (sys : InfraSystem) (ops : List String) (k : Nat) : Prop :=
  sys.prodClusters ≠ [] ∧ ops.Nodup ∧ ops.length ≥ k ∧
  ∀ c ∈ sys.prodClusters, ∀ actors : List String,
    (∀ u ∈ actors, u ∈ ops) → actors.Nodup → actors.length ≥ k →
    Reachable sys actors (.prodCluster c)`}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">4. Hypotheses et arbre</h2>
      <p>
        Les preuves reposent sur 5 hypotheses explicites dans{' '}
        <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean`}>Assumptions.lean</a>{' '}
        (toutes utilisees par le theoreme final <code>realWorld_deployment_safe</code>) :
      </p>
      <ol>
        <li>
          <strong>Cryptographie</strong> (<code>sigUnforgeable</code>) : personne ne peut forger la
          signature d&apos;un autre operateur.
        </li>
        <li>
          <strong>Hook Argo / Cluster</strong> (<code>hookEnforcesSigQuorum</code>) : le controle
          des signatures 2/3 tourne dans le cluster (<code>lattiqa-tools</code>), pas dans GitHub
          Actions.
        </li>
        <li>
          <strong>AWS &amp; EKS</strong> : AWS applique bien les policies IAM/OIDC et EKS les
          droits RBAC (<code>awsEnforcesIamAndRbac</code>). <em>Hypothese temporaire :</em> aucun
          deploiement direct via la Console ou l&apos;API AWS (<code>noAwsOutOfBandBypass</code>),
          en attendant d&apos;ajouter et d&apos;importer les policies Cedar depuis Terraform.
        </li>
        <li>
          <strong>Isolation applicative</strong> (<code>appCannotSubstituteInfra</code>) :
          l&apos;application deployee (<code>lattiqa-delivery</code>) ne peut pas modifier
          l&apos;infra AWS/EKS.
        </li>
        <li>
          <strong>Import Terraform</strong> (<code>tfAndLoaderSound</code>) :{' '}
          <code>terraform show -json</code> et <code>TfLoader.lean</code> contiennent bien tous les
          acces prod existants.
        </li>
      </ol>
      <p>
        L&apos;arbre ci-dessous est genere directement depuis <code>lattiqaAssumptionTree</code>{' '}
        dans <code>Assumptions.lean</code> (qui copie 1-pour-1 ces 5 blocs) :
      </p>

      <ZoomableMermaid
        caption="Arbre des hypotheses (genere depuis Assumptions.lean)"
        chart={ASSUMPTIONS_TREE_MERMAID}
      />

      <hr className="qr-divider" />

      <h2 className="section-heading">5. La preuve en Lean 4</h2>
      <p>
        Dans <a href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean`}>Proofs.lean</a> :
      </p>
      <ul>
        <li>
          <strong>Avant patch :</strong> on prouve que <code>b0l0k</code> seul atteint{' '}
          <code>lattiqa-prod-eu</code> (la regle 1A est bien cassee sur l&apos;infra actuelle).
        </li>
        <li>
          <strong>Apres patch (1A) :</strong> on marque toute la zone avant le hook cluster
          (utilisateurs, GitHub) dans <code>preQuorumZone</code>. Comme chaque fleche qui sort de
          cette zone exige au moins 2 signatures, un utilisateur seul reste bloque.
        </li>
        <li>
          <strong>Apres patch (1B) :</strong> avec 2 operateurs distincts, le hook passe et Lean
          verifie automatiquement par <code>decide</code> qu&apos;un chemin IAM + EKS valide mene a
          chacun des 3 clusters.
        </li>
      </ul>

      <LeanCodeBlock
        title="LattiqaFormal/Proofs.lean & Assumptions.lean"
        href={`${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean#L172-L215`}
        code={`-- 1. Infra actuelle : b0l0k seul peut deployer en prod (1A cassee)
theorem loaded_deployFlow_current_violates_1A :
    ¬ Inv1A_NoSingleUserProdDeploy loadedDeployFlowCurrent := by
  intro h1A
  have hreach : Reachable loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") :=
    canReachWithActors_sound loadedDeployFlowCurrent ["b0l0k"] (.prodCluster "lattiqa-prod-eu") 5 (.ghUser "b0l0k")
      (Reachable.actor (by simp)) (by decide)
  exact h1A "b0l0k" ⟨"lattiqa-prod-eu", by decide, hreach⟩

-- 2. Infra patchee : aucun utilisateur seul ne passe le hook (1A prouvee)
theorem loaded_deployFlow_target_satisfies_1A :
    Inv1A_NoSingleUserProdDeploy loadedDeployFlowTarget :=
  inv1A_of_cutSet preQuorumZone loadedDeployFlowTarget
    (fun _ => rfl) (fun _ _ => rfl) (by decide)

-- 3. Infra patchee : 2/3 operateurs atteignent les 3 clusters (1B prouvee)
theorem loaded_deployFlow_target_satisfies_1B :
    Inv1B_QuorumCanProdDeploy loadedDeployFlowTarget selectedOperators 2 := by
  ...
  rcases hc' with rfl | rfl | rfl
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-tools") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-eu") 4 infraApplyWf hwf (by decide)
  · exact canReachActorFree_sound loadedDeployFlowTarget (u :: rest) (.prodCluster "lattiqa-prod-us") 4 infraApplyWf hwf (by decide)

-- 4. Lien avec le monde reel : utilise les 5 hypotheses de DeploymentFlowTrust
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
