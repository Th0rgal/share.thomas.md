# Analyse de natation (`/swimming`)

La page `/swimming` présente directement la télémétrie anonymisée de la séance du 29 novembre 2026 (43 boucles suivies en 2D et 3D avec `willalexm/vitpose-l-swimxyz`, synchronisées avec les capteurs Oura Ring 5) et permet d’y superposer une vidéo locale (`.mp4` complet ou clips `loop_01.mp4…loop_43.mp4`) **100 % dans le navigateur**.

Conserver les vidéos originales, la base `oura.db`, le numéro de série de la bague et les coordonnées GPS en dehors de ce dépôt public.

## Synchroniser la vidéo et Oura Ring 5

1. Examiner les horodatages du MP4 avec `ffprobe -v error -show_format -show_streams VIDEO.mp4`. Sur Android/Dolby Vision, `creation_time` correspond à la fin d’enregistrement : `creation_time - duration` doit recouper l’horodatage local du nom de fichier (ici `15:53:40.972 UTC` / WET).
2. Utiliser les ancres `time_sync` et `rtc_beacon` d’`open_oura` pour convertir le compteur interne de la bague en temps UTC.
3. En natation diurne, Oura Ring 5 bascule des intervalles optiques haute qualité (`0x80`, seulement 5 points `q=1` pendant les 26 min) vers le suivi d’exercice :
   - **`0x73` (`ehr_trace_event`)** : fenêtres spectrales de 12 s sur 2 canaux ; le suivi Viterbi sur la bande cardiaque (96–172 bpm) sépare la fréquence cardiaque de l’harmonique de cadence de nage (~67–70 coups/min).
   - **`0x74` (`ehr_acm_intensity_event`)** : intensité d’accéléromètre à 0,5 Hz (794 points).
   - **`0x50` / `0x46`** : MET et température cutanée (verrouillage thermique de l’eau à 31,1 °C).
   - **`0x8b` (`spo2_r_pi_event`)** : 0 événement en nage diurne (Oura Ring 5 ne mesure la SpO₂ que la nuit ; la page affiche donc la ligne de base nocturne du 29 nov., 5 509 échantillons, moyenne 95,1 %).

```bash
python app/swimming/tools/export_session.py VIDEO.mp4 oura.db session.json \
  --open-oura /path/to/open_oura \
  --video-start 2026-11-29T15:53:40.972+00:00 \
  --vision vision.json
```

## Pipeline de suivi retenu (caméra sur un seul côté du bassin)

1. **Détection des 43 boucles** : scan rapide des images-clés (`-skip_frame nokey`) + masque géométrique du couloir proche (excluant la « Pista Rápida » adjacente).
2. **Détection chirurgicale du nageur** : fond médian du bassin + delta couleur peau/maillot sur le polygone du couloir proche (élimine les reflets et l’écume).
3. **Pose 2D + relèvement 3D** : `willalexm/vitpose-l-swimxyz` (`vitpose-l-swimxyz-mv.onnx` + `lifter-swimxyz-realistic.onnx` sur fenêtres glissantes de 27 images) produisant les 17 articulations COCO 2D et 3D en mètres sur chaque boucle (approche crawl, virage culbute, coulée sous-marine, reprise).

## Comparatif des modèles (Hugging Face)

Le tableau interactif sur `/swimming` compare les modèles évalués sur GPU (`NVIDIA GB10 · dgx-spark`, `PyTorch CUDA` + `onnxruntime-gpu` `CUDAExecutionProvider`) sur **60 images réparties sur les 43 boucles** (approche crawl, virage, coulée sous-marine et reprise), plus deux références CPU (`RTMPose-S` et `MediaPipe Full`) sur le même jeu :

- **Spécialisés natation** : `willalexm/vitpose-l-swimxyz`, `Nobut1/nobut-swimmer-pose` (export FP16 vérifié du même checkpoint : 306/306 tenseurs communs, similarité cosinus moyenne `0,999998`, 1,83× plus rapide sur GPU), `KadyT/Swimmer` (YOLO11-pose 7 pts)
- **Fondation / Dense / Généralistes** : `facebook/sapiens-pose-0.3b-torchscript` (308 points Goliath mappés vers COCO-17), `usyd-community/vitpose-plus-huge`, `stanfordmimi/synthpose-vitpose-huge-hf`, `usyd-community/vitpose-plus-large`, `usyd-community/vitpose-base-simple`
- **Temps réel & CPU** : `Ultralytics/yolo11x-pose.pt`, `fashn-ai/DWPose`, `open-mmlab/rtmpose-l`, `open-mmlab/rtmpose-s`, `google/mediapipe-pose-landmarker-full`
- **Détection & segmentation** : `Ultralytics/yolo11x.pt`, `PekingU/rtdetr_v2_r50vd`, `facebook/sam2.1-hiera-small`
