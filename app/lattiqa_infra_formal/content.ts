export const TITLE = 'Lattiqa Infra : Vérification Formelle en Lean 4'

export const DEPLOY_FLOW_MERMAID = `flowchart LR
  subgraph gh_users["GitHub Operators"]
    gh_user_alice["GitHub User: alice"]
    gh_user_bob["GitHub User: bob"]
    gh_user_carol["GitHub User: carol"]
  end
  subgraph gh_infra["Infra Flow (Lattiqa/lattiqa-infra · Terraform)"]
    gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main["GH Workflow: infra-apply-run.yml @ refs/heads/main"]
    verifier_github_actions_gh_tfplan_quorum_verifier["Quorum Verifier: gh-tfplan-quorum-verifier"]
  end
  subgraph aws_tools["AWS Tools Account (lattiqa-tools)"]
    aws_role_474398633918_lattiqa_infra_tools_apply["IAM Role: lattiqa-infra-tools-apply (474398633918)"]
    k8s_grp_lattiqa_tools_lattiqa_infra_component_apply["K8s Group: lattiqa-infra-component-apply"]
    prod_lattiqa_tools["PROD EKS: lattiqa-tools"]
  end
  subgraph aws_eu["AWS Production EU (lattiqa-prod-eu)"]
    aws_role_eu_acct_lattiqa_infra_eu_apply["IAM Role: lattiqa-infra-eu-apply (eu-acct)"]
    k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply["K8s Group: lattiqa-infra-component-apply"]
    prod_lattiqa_prod_eu["PROD EKS: lattiqa-prod-eu"]
  end
  subgraph aws_us["AWS Production US (lattiqa-prod-us)"]
    aws_role_us_acct_lattiqa_infra_us_apply["IAM Role: lattiqa-infra-us-apply (us-acct)"]
    k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply["K8s Group: lattiqa-infra-component-apply"]
    prod_lattiqa_prod_us["PROD EKS: lattiqa-prod-us"]
  end
  gh_user_alice ==>|"[GH] submit signed tfplan SHA-256"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_bob -->|"[GH] submit signed tfplan SHA-256"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_carol -->|"[GH] submit signed tfplan SHA-256"| verifier_github_actions_gh_tfplan_quorum_verifier
  verifier_github_actions_gh_tfplan_quorum_verifier ==>|"[Crypto 2/3] verify 2/3 tfplan sigs (GH Action / Lean4)"| gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-tools-apply)"| aws_role_474398633918_lattiqa_infra_tools_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main ==>|"[TF] OIDC AssumeRole (lattiqa-infra-eu-apply)"| aws_role_eu_acct_lattiqa_infra_eu_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-us-apply)"| aws_role_us_acct_lattiqa_infra_us_apply
  aws_role_474398633918_lattiqa_infra_tools_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_tools_lattiqa_infra_component_apply
  aws_role_eu_acct_lattiqa_infra_eu_apply ==>|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply
  aws_role_us_acct_lattiqa_infra_us_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply
  k8s_grp_lattiqa_tools_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_tools
  k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply ==>|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_prod_eu
  k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_prod_us
  classDef quorum stroke:#16a34a,stroke-width:3px
  class aws_role_eu_acct_lattiqa_infra_eu_apply,gh_user_alice,gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main,k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply,prod_lattiqa_prod_eu,verifier_github_actions_gh_tfplan_quorum_verifier quorum`

export const ASSUMPTIONS_TREE_MERMAID = `flowchart TD
  root_tcb["DeploymentFlowTrust (Hypothèses — Déploiement Terraform) [Global]\\nChaque feuille est utilisée par la preuve Lean 4"]
  root_tcb --> crypto_trust
  root_tcb --> gh_actions_trust
  root_tcb --> aws_trust
  root_tcb --> app_isolation
  root_tcb --> extractor_trust
  crypto_trust["1. Cryptographie (CryptoTrust) [Crypto]\\nClés privées isolées entre opérateurs"]
  crypto_trust --> sig_unforgeable
  sig_unforgeable["Signatures infalsifiables (sigUnforgeable) [Crypto]\\nUn opérateur seul ne peut pas forger la signature d'un autre"]
  gh_actions_trust["2. GitHub Actions (GithubActionsTrust) [GitHub Actions]\\nExécution honnête du workflow infra-apply-run.yml"]
  gh_actions_trust --> gh_runs_verifier
  gh_runs_verifier["Vérification 2/3 dans la GH Action (ghActionsRunsSigVerifier) [GitHub Actions]\\ninfra-apply-run.yml exécute verifySignatureQuorum (Lean 4) sur le tfplan avant apply + OIDC intègre"]
  aws_trust["3. AWS & EKS (AwsControlPlaneTrust) [AWS / EKS]\\nCe qu'AWS et Kubernetes appliquent à l'exécution"]
  aws_trust --> aws_iam_rbac
  aws_trust --> cedar_gap
  aws_iam_rbac["Application IAM & RBAC (awsEnforcesIamAndRbac) [AWS / EKS]\\nAWS STS valide les jetons OIDC, IAM applique les policies et EKS les droits RBAC"]
  cedar_gap["Pas de contournement Console/API AWS (noAwsOutOfBandBypass) [À prouver (Cedar)]\\nTEMPORAIRE (en attente des policies Cedar) : aucun accès direct hors pipeline Terraform"]
  app_isolation["4. Isolation déploiements clients (AppIsolationTrust) [Isolation Client]\\nSépare Terraform du flow client lattiqa-delivery / ArgoCD"]
  app_isolation --> app_no_sub
  app_no_sub["Les déploiements clients ne touchent pas l'infra (appCannotSubstituteInfra) [Isolation Client]\\nLes installations gérées par lattiqa-delivery / ArgoCD restent confinées à leurs namespaces"]
  extractor_trust["5. Import Terraform (ExtractorTrust) [Import TF]\\nFidélité de l'import vers Lean 4"]
  extractor_trust --> tf_loader_sound
  tf_loader_sound["Complétude terraform show -json (tfAndLoaderSound) [Import TF]\\nterraform show -json + TfLoader contiennent tous les rôles IAM et accès EKS de prod"]`

export const REPO_URL = 'https://github.com/Th0rgal/lattiqa-infra-formal'
export const COMMIT = 'f696774'

export const RAW_MARKDOWN = `# ${TITLE}

Commit vérifié : [\`${COMMIT}\`](${REPO_URL}/tree/${COMMIT}) (42 preuves vérifiées, 0 sorry, \`--check-snapshot\` OK).

## Périmètre : déploiement Terraform uniquement

Dans \`Lattiqa/lattiqa-infra\`, il y a deux flows distincts :
1. **Déploiement Terraform (\`lattiqa-infra\`)** : \`infra-plan.yml\` produit un plan sauvegardé (run ID + SHA-256), puis \`infra-apply-run.yml\` (GitHub Actions) assume un rôle AWS OIDC et applique Terraform sur \`lattiqa-tools\`, \`lattiqa-prod-eu\`, \`lattiqa-prod-us\`. Il n'y a pas d'ArgoCD dans ce flow.
2. **Déploiement client / applicatif (\`lattiqa-delivery\`)** : flow séparé (Helm + Kargo + ArgoCD) pour les namespaces clients.

Cette preuve porte sur le **déploiement Terraform**. La vérification des signatures 2/3 sur le SHA-256 du \`tfplan\` s'exécute directement dans la GitHub Action \`infra-apply-run.yml\` (potentiellement avec le binaire Lean 4 \`QuorumVerifier\`).

## 1. Modèle et import Terraform

- **Import automatique** : [TfLoader.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/TfLoader.lean) lit \`terraform show -json\`, bloque sur \`NotResource\`, \`NotPrincipal\`, toute condition IAM inconnue ou JSON invalide, et filtre les règles \`AWS\` / \`Federated\` par principal exact.
- **Partie écrite à la main** : [LattiqaInfra.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LattiqaInfra.lean) définit les 3 opérateurs (\`alice\`, \`bob\`, \`carol\`) et le patch \`applyDeployQuorumPatch\` qui remplace l'accès 1/1 \`b0l0k\` par \`gh-tfplan-quorum-verifier\` (2/3 signatures dans \`infra-apply-run.yml\`).
- **Snapshot** : \`lake exe lattiqa-verify --emit-snapshot\` génère [LoadedSnapshot.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/LoadedSnapshot.lean) et [LOADED_MODEL_REVIEW.md](${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md). \`--check-snapshot\` vérifie l'identité bit à bit avec les JSON.

## 2. Diagramme du modèle (Déploiement Terraform, cible 2/3)

\`\`\`mermaid
${DEPLOY_FLOW_MERMAID}
\`\`\`

## 3. Spécification cible

- **1A** : un utilisateur GitHub seul ne peut pas déployer en prod (\`Inv1A_NoSingleUserProdDeploy\`).
- **1B** : 2 opérateurs sur 3 peuvent déployer sur les 3 clusters (\`Inv1B_QuorumCanProdDeploy\`).

## 4. Hypothèses et arbre

\`\`\`mermaid
${ASSUMPTIONS_TREE_MERMAID}
\`\`\`

## 5. La preuve en Lean 4

Voir [Proofs.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Proofs.lean) et [Assumptions.lean](${REPO_URL}/blob/${COMMIT}/LattiqaFormal/Assumptions.lean).
`
