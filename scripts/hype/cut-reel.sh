#!/usr/bin/env bash
# Cut a ~14s vertical hype edit for the playoff picker (PHA-5782).
#
#   cut-reel.sh <video.mp4> <audio.m4a> <out.mp4> <finale_t> <t1> [t2 ...]
#
# Inputs are a team's official match-highlights video/audio (yt-dlp), plus the
# times of its loudest moments (short-term loudness peaks: the caster screaming
# at a multi-kill) and the clinch moment. Each peak becomes a ~1.25s shot taken
# just before the peak (the frag, not the reaction), center-cropped to 9:16,
# opened with a white flash and a synthesized sub-bass hit. The clinch closes it
# in slow motion with the audio pitched down. No music: nothing to license.
#
# Output is H.264/AAC, 720x1280, faststart, so iOS can autoplay it muted inline.
set -euo pipefail
VID=$1 AUD=$2 OUT=$3 FIN=$4; shift 4
W=/tmp/cut-reel.$$; mkdir -p "$W"; trap 'rm -rf "$W"' EXIT
SHOT=1.25
VF_CROP="crop=ih*9/16:ih,scale=720:1280:flags=lanczos,setsar=1,fps=30"
ENC=(-c:v libx264 -preset medium -crf 27 -pix_fmt yuv420p -c:a aac -b:a 128k -ar 48000 -ac 2)
# Sub-bass hit: 55Hz decaying sine with a click of noise on top.
THUMP="aevalsrc='0.9*sin(2*PI*55*t)*exp(-9*t)+0.25*(random(0)-0.5)*exp(-60*t)|0.9*sin(2*PI*55*t)*exp(-9*t)+0.25*(random(1)-0.5)*exp(-60*t)':s=48000:d=0.45"

i=0
for t in "$@"; do
  s=$(awk -v t="$t" 'BEGIN{printf "%.2f", (t-2.6<0?0:t-2.6)}')
  ffmpeg -nostdin -loglevel error -y -ss "$s" -t $SHOT -i "$VID" -ss "$s" -t $SHOT -i "$AUD" -f lavfi -i "$THUMP" \
    -filter_complex "[0:v]$VF_CROP,fade=t=in:st=0:d=0.1:color=white,eq=contrast=1.08:saturation=1.15[v];\
[1:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.02,afade=t=out:st=$(awk -v d=$SHOT 'BEGIN{print d-0.04}'):d=0.04[a1];\
[a1][2:a]amix=inputs=2:duration=first:normalize=0[a]" \
    -map "[v]" -map "[a]" -t $SHOT "${ENC[@]}" "$W/$(printf %02d $i).mp4"
  i=$((i+1))
done

# Finale: 2s around the clinch, slowed to ~3.1s, zoomed in a touch, pitched down.
fs=$(awk -v t="$FIN" 'BEGIN{printf "%.2f", t-3.2}')
ffmpeg -nostdin -loglevel error -y -ss "$fs" -t 2 -i "$VID" -ss "$fs" -t 2 -i "$AUD" -f lavfi -i "$THUMP" \
  -filter_complex "[0:v]setpts=PTS/0.65,crop=ih*9/16/1.12:ih/1.12,scale=720:1280:flags=lanczos,setsar=1,fps=30,fade=t=in:st=0:d=0.15:color=white,eq=contrast=1.1:saturation=1.2[v];\
[1:a]aresample=48000,aformat=channel_layouts=stereo,asetrate=48000*0.65,aresample=48000,afade=t=in:d=0.02,afade=t=out:st=2.6:d=0.45[a1];\
[a1][2:a]amix=inputs=2:duration=first:normalize=0[a]" \
  -map "[v]" -map "[a]" "${ENC[@]}" "$W/99.mp4"

ls "$W"/*.mp4 | sort | sed "s/^/file '/; s/$/'/" > "$W/list.txt"
ffmpeg -nostdin -loglevel error -y -f concat -safe 0 -i "$W/list.txt" "${ENC[@]}" -af "loudnorm=I=-14:TP=-1" -movflags +faststart "$OUT"
