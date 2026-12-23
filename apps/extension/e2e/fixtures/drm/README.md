A ClearKey-protected DASH stream for the e2e test: H.264 160×90, 3 segments of 2 s, CENC (AES-CTR, subsample).
Made from ffmpeg's `-f dash -seg_duration 2` output, then `python3 encrypt.py <ffmpeg dir> <out dir>`
(ffmpeg's own CENC leaves the IVs out of fragments). Key ID a1b2c3d4e5f60718293a4b5c6d7e8f90,
key 0123456789abcdef0123456789abcdef. The e2e server answers ClearKey license requests at /license
when they carry the header X-License-Token: test.
