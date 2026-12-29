#!/bin/bash
D=/tmp/xm; P=/tmp/claude-0/s/010750660354/scratchpad/prof
touch $D/STOP; sleep 2; pkill -f "render.cjs" ; pkill -f "zzmockapp" ; sleep 1
rm -f $D/STOP $D/READY $D/*.sock
cd /home/user/excalidraw-mac
(NODE_PATH=/opt/node-tools/node_modules nohup node $P/render.cjs $D/render.sock > $D/render.log 2>&1 &)
(MOCK_DIR=$D MOCK_COUNT=8 nohup npx vitest run --project renderer excalidraw-app/src/assistant/zzmockapp.test.js > $D/mock.log 2>&1 &)
for i in $(seq 1 60); do [ -f $D/READY ] && echo ready && exit 0; sleep 1; done; echo FAILED; tail $D/mock.log
