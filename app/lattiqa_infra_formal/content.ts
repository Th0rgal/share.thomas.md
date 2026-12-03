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
  gh_user_alice -->|"[GH] sig_1, sig_2 (workflow_dispatch -> infra-apply.yml)"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_bob -->|"[GH] sig_1, sig_2 (workflow_dispatch -> infra-apply.yml)"| verifier_github_actions_gh_tfplan_quorum_verifier
  gh_user_carol -->|"[GH] sig_1, sig_2 (workflow_dispatch -> infra-apply.yml)"| verifier_github_actions_gh_tfplan_quorum_verifier
  verifier_github_actions_gh_tfplan_quorum_verifier ==>|"[Crypto] verify 2/3 plan.json sigs (Lean 4 SignatureQuorum)"| gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-tools-apply)"| aws_role_474398633918_lattiqa_infra_tools_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-eu-apply)"| aws_role_eu_acct_lattiqa_infra_eu_apply
  gh_wf_Lattiqa_lattiqa_infra_infra_apply_run_yml_refs_heads_main -->|"[TF] OIDC AssumeRole (lattiqa-infra-us-apply)"| aws_role_us_acct_lattiqa_infra_us_apply
  aws_role_474398633918_lattiqa_infra_tools_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_tools_lattiqa_infra_component_apply
  aws_role_eu_acct_lattiqa_infra_eu_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply
  aws_role_us_acct_lattiqa_infra_us_apply -->|"[TF] eks_access_entry (lattiqa-infra-component-apply)"| k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply
  k8s_grp_lattiqa_tools_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_tools
  k8s_grp_lattiqa_prod_eu_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_prod_eu
  k8s_grp_lattiqa_prod_us_lattiqa_infra_component_apply -->|"[K8s] K8s ClusterRoleBinding (lattiqa-infra-component-apply)"| prod_lattiqa_prod_us
  classDef quorum stroke:#16a34a,stroke-width:3px
  class verifier_github_actions_gh_tfplan_quorum_verifier quorum`

export const ASSUMPTIONS_TREE_MERMAID = `flowchart TD
  root_tcb["DeploymentFlowTrust<br/>6 feuilles utilisées par la preuve Lean 4"]
  root_tcb --> crypto_trust
  root_tcb --> gh_actions_trust
  root_tcb --> aws_trust
  root_tcb --> app_isolation
  root_tcb --> extractor_trust
  crypto_trust["1. CryptoTrust<br/>Clés et signatures"]
  crypto_trust --> sig_unforgeable
  crypto_trust --> pub_keys_authentic
  sig_unforgeable["sigUnforgeable<br/>Impossible de forger<br/>la signature d'un autre"]
  pub_keys_authentic["pubKeysAuthentic<br/>Les clés de quorum-pubkeys.json<br/>appartiennent bien à A, B, C"]
  gh_actions_trust["2. GithubActionsTrust<br/>Workflow infra-apply.yml + main"]
  gh_actions_trust --> gh_runs_verifier
  gh_runs_verifier["ghActionsRunsSigVerifier<br/>Exécute SignatureQuorum (Lean 4)<br/>avant OIDC + main protégé (2 revues)"]
  aws_trust["3. AwsControlPlaneTrust<br/>Exécution AWS & EKS"]
  aws_trust --> aws_iam_rbac
  aws_trust --> cedar_gap
  aws_iam_rbac["awsEnforcesIamAndRbac<br/>STS valide OIDC, IAM les<br/>policies et EKS le RBAC"]
  cedar_gap["noAwsOutOfBandBypass<br/>TEMPORAIRE (avant Cedar) :<br/>pas d'accès Console/API direct"]
  app_isolation["4. AppIsolationTrust<br/>Isolation lattiqa-delivery"]
  app_isolation --> app_no_sub
  app_no_sub["appCannotSubstituteInfra<br/>Les déploiements clients ArgoCD<br/>ne touchent pas l'infra AWS/EKS"]
  extractor_trust["5. ExtractorTrust<br/>Import Terraform -> Lean 4"]
  extractor_trust --> tf_loader_sound
  tf_loader_sound["tfAndLoaderSound<br/>terraform show -json + TfLoader<br/>couvrent tous les accès prod"]`

export const REPO_URL = 'https://github.com/Th0rgal/lattiqa-infra-formal'
export const COMMIT = 'c0aa13d'

export const RAW_MARKDOWN = `# ${TITLE}

Commit vérifié : [\`${COMMIT}\`](${REPO_URL}/tree/${COMMIT}) (41 preuves vérifiées via \`turbo-lean\`, 0 sorry, \`--check-snapshot\` OK).

## Architecture en deux bibliothèques

- **\`InfraSpec/\`** : librairie générique réutilisable (\`Model\`, \`Invariants\`, \`QuorumVerifier\`, \`Dsl\`, \`Reachability\`, \`Assumptions\`, \`Loaders/*\`).
- **\`Lattiqa/\`** : threat model spécifique à Lattiqa (\`Config\`, \`LoadedSnapshot\`, \`AssumptionsTree\`, \`Proofs\`, \`Mutants\`).

## Périmètre et flow de signature (A, B, C)

Cette preuve porte sur le **déploiement Terraform** (\`lattiqa-infra\`, sans ArgoCD) pour \`lattiqa-tools\`, \`lattiqa-prod-eu\` et \`lattiqa-prod-us\` :
1. **Plan** : \`Infra · Plan\` sauvegarde le plan et son reçu \`plan.json\` (\`stack\`, \`revision\`, \`runId\`, \`runAttempt\`, \`planSha256\`).
2. **Signatures** : 2 opérateurs parmi \`alice\`, \`bob\`, \`carol\` signent localement ce reçu avec \`ssh-keygen -Y sign -n lattiqa-tfplan\`.
3. **Apply** : un opérateur passe \`sig_1\` et \`sig_2\` en inputs \`workflow_dispatch\` de \`infra-apply.yml\`, qui vérifie les 2 signatures distinctes via \`SignatureQuorum.lean\` (clés publiques dans \`config/quorum-pubkeys.json\` sur \`main\`) avant \`configure-aws-credentials\` (OIDC).

## 1. Construction du modèle

- **Sources** : \`terraform show -json\` ([TfLoader.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/TfLoader.lean)), \`gh-gates-current.json\` ([GhLoader.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Loaders/GhLoader.lean)), et patch 2/3 ([Lattiqa/Config.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Config.lean)).
- **Snapshot** : \`turbo-lean build && .lake/build/bin/lattiqa-verify --emit-snapshot\` génère [Lattiqa/LoadedSnapshot.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/LoadedSnapshot.lean) et [LOADED_MODEL_REVIEW.md](${REPO_URL}/blob/${COMMIT}/LOADED_MODEL_REVIEW.md).

\`\`\`mermaid
${DEPLOY_FLOW_MERMAID}
\`\`\`

*Vert = barrière 2/3 obligatoire (vérifiée dans \`infra-apply.yml\` avant OIDC).*

## 2. Spécification cible

- **1A** : \`Inv1A_NoSingleUserProdDeploy\` (un utilisateur seul ne peut pas déployer en prod).
- **1B** : \`Inv1B_QuorumCanProdDeploy\` (2 opérateurs sur 3 peuvent déployer sur les 3 clusters).

## 3. Hypothèses

\`\`\`mermaid
${ASSUMPTIONS_TREE_MERMAID}
\`\`\`

## 4. La preuve en Lean 4

Voir [Lattiqa/Proofs.lean](${REPO_URL}/blob/${COMMIT}/Lattiqa/Proofs.lean) et [InfraSpec/Assumptions.lean](${REPO_URL}/blob/${COMMIT}/InfraSpec/Assumptions.lean).
`
