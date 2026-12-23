Made with ffmpeg from testsrc (160×90, 25 fps, H.264, 2 s GOP, Constrained Baseline yuv420p so browsers can play it) and a sine tone (AAC).

- template.mpd, init-stream*.m4s, chunk-stream*-0000{1,2}.m4s: `-f dash -seg_duration 2 -use_timeline 1 -use_template 1`, video and audio in separate adaptation sets; only the first two segments of each are kept.
- single.mp4: one fragmented MP4 with a global sidx (`-movflags +frag_keyframe+empty_moov+default_base_moof+global_sidx -frag_duration 2000000`). Boxes: ftyp 0-27, moov 28-791, sidx 792-867, then moof+mdat at 868, 9653 and 21281 (ends 34280), then mfra.
- cenc.mp4: fragmented MP4 encrypted with `-encryption_scheme cenc-aes-ctr` (sample entry encv, frma avc1).
- cenc-init.m4s, cenc-seg-{1,2}.m4s: the ClearKey stream of the extension's e2e fixtures (apps/extension/e2e/fixtures/drm), KID a1b2c3d4e5f60718293a4b5c6d7e8f90, scheme cenc, no pssh.
