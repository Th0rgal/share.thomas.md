# Analyse de natation

La page `/swimming` ouvre un MP4 et un JSON de séance directement dans le navigateur. Conserver la vidéo, la base SQLite et les exports individuels en dehors du dépôt du site.

## Synchroniser la vidéo et Oura

1. Examiner les horodatages du MP4 avec `ffprobe -v error -show_format -show_streams VIDEO.mp4`. Vérifier si `creation_time` correspond au début de l’enregistrement et si l’heure du nom de fichier est locale. Renseigner le début confirmé en ISO 8601 avec le fuseau.
2. Utiliser les points d’ancrage `time_sync` et `rtc_beacon` d’open_oura pour convertir le compteur de la bague en heure UTC. Le BLE importe les événements après la séance, parfois par lots, donc l’heure de téléchargement ne donne pas l’heure de mesure.
3. L’exporteur calcule le pouls à partir des intervalles interbattements valides et prend la médiane par seconde. La courbe d’oxygénation utilise uniquement les événements avec un pourcentage SpO₂ et un horodatage exploitable. Elle reste vide si la bague fournit seulement un ratio optique R/PI ou si l’enregistrement n’a aucune mesure correspondante.

```bash
python app/swimming/tools/export_session.py VIDEO.mp4 oura.db session.json \
  --open-oura /path/to/open_oura \
  --video-start YYYY-MM-DDTHH:MM:SS+01:00 \
  --vision vision.json
```

`--vision` est facultatif. Le JSON associé peut contenir les listes `poses` et `position` du banc d’essai, ainsi que `passages`. Chaque passage contient `start`, `end` et `label`. Les temps sont en secondes depuis la première image. Une pose contient 17 points COCO normalisés par la largeur et la hauteur de l’image. Les points invisibles sont représentés par `null`. Le décalage Oura dans la page déplace uniquement les mesures physiologiques.

## Comparer les modèles

- Tester MediaPipe Pose Landmarker Full comme référence CPU, RTMPose-s pour la vitesse, ViTPose Base Simple pour un second estimateur de pose et ViTPose++ Base/SynthPose comme candidats supplémentaires. SynthPose utilise un schéma d’articulations étendu. Mapper uniquement les articulations communes avant de comparer les résultats. [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) · [RTMPose](https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose) · [ViTPose ONNX](https://huggingface.co/onnx-community/vitpose-base-simple) · [ViTPose++](https://huggingface.co/usyd-community/vitpose-plus-base) · [SynthPose](https://huggingface.co/stanfordmimi/synthpose-vitpose-huge-hf)
- Utiliser les mêmes images et les mêmes boîtes pour chaque estimateur. Annoter les articulations visibles à l’entrée et à la sortie du champ, pendant les éclaboussures et près de la paroi. Les prédictions manquantes comptent dans le dénominateur du PCK. Vérifier aussi visuellement les inversions gauche/droite.
- Pour le suivi d’une vidéo entière, initialiser le nageur dans sa ligne d’eau et relancer le suivi à chaque retour dans le champ. Tester SAM 2.1 pour la trajectoire du masque et CoTracker3 pour la continuité des points visibles, avec les mêmes extraits. Mesurer la perte du sujet, les échanges d’identité et le temps de réacquisition. [SAM 2.1](https://huggingface.co/facebook/sam2.1-hiera-small) · [CoTracker3](https://huggingface.co/facebook/cotracker3)
- Faire tourner les mêmes lots d’images sur T4 et L4 avant d’essayer un GPU plus grand. Comparer la latence médiane et la mémoire. Garder le temps de décodage séparé du temps d’inférence. Annoter les passages sur le seul côté filmé. La position représente un pourcentage horizontal de l’image.

Le banc d’essai en Python requiert `opencv-python`, `numpy`, `mediapipe` pour le premier modèle et `rtmlib` pour RTMPose. Installer `onnxruntime` sur CPU ou `onnxruntime-gpu` et un environnement CUDA compatible sur Colab. Les poids attendus sont un fichier MediaPipe `.task`, le `end2end.onnx` RTMPose-s et le `model.onnx` ViTPose Base Simple.

```bash
python app/swimming/tools/pose_benchmark.py vitpose model.onnx VIDEO.mp4 frames.json vitpose.json --device cuda
```

`frames.json` est une liste d’objets contenant `time`, `box` sous la forme `[x1, y1, x2, y2]` et éventuellement `visible`, une liste de 17 points de référence ou `null`. Les boîtes et les points sont normalisés dans l’image entière. Les scores bruts des modèles ont des échelles différentes. Comparer le PCK et la couverture sur les points annotés pour sélectionner un modèle, puis ajuster le seuil sur un échantillon distinct.

### Premier essai sur SwimXYZ

Quatre images du quadrant sous-marin de la démo publique. Les boîtes manuelles sont dans `swimxyz-boxes.json`. Pour retrouver le cadrage, extraire le quadrant inférieur droit avec `ffmpeg -i sample.mp4 -vf crop=960:540:960:540 -an underwater.mp4`. Latence CPU médiane sur quatre images avec une itération de préchauffage. [Démo SwimXYZ](https://g-fiche.github.io/research-pages/swimxyz/)

| Modèle | Images avec points émis | Points émis | Latence médiane |
| --- | ---: | ---: | ---: |
| MediaPipe Full | 0/4 | 0/68 | 13 ms |
| RTMPose-s | 3/4 | 36/68 | 9 ms |
| ViTPose Base Simple | 4/4 | 65/68 | 171 ms |

Ces images ont des boîtes mais aucune coordonnée d’articulation de référence. Le nombre de points émis au seuil brut de 0,30 caractérise la sortie du modèle sur cet échantillon. La précision reste à mesurer sur des points annotés.
