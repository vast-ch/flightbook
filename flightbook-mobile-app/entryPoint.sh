#!/bin/sh
set -xe
: "${API_URL?Need an api url}"

# environment.docker.ts bakes in REPLACE_API_URL. Which bundle file ends up
# holding it is the bundler's choice (it moved from a chunk-*.js into main-*.js
# with the Angular 22 / standalone build), so patch every script, not a pattern.
sed -i "s#REPLACE_API_URL#$API_URL#g" /usr/share/nginx/html/*.js

# Fail the container rather than serve an app that calls "REPLACE_API_URL".
if grep -l "REPLACE_API_URL" /usr/share/nginx/html/*.js; then
    echo "REPLACE_API_URL is still in the files above" >&2
    exit 1
fi

exec "$@"
