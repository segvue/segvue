The hls/ test segments encrypted with HLS AES-128 (CBC, PKCS#7), key `aes.key`
(bytes 01..10), IV = media sequence number:

    K=0102030405060708090a0b0c0d0e0f10
    for i in 0 1 2 3; do openssl enc -aes-128-cbc -K $K -iv $(printf '%032x' $i) -in ../hls/seg_$i.ts -out seg_$i.ts; done
