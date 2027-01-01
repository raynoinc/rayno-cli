# Carries the `rayno` menu to a server through the registry:
#   docker run --rm --pull always -v /usr/local/bin:/out ghcr.io/raynoinc/rayno-cli
# Built and pushed by publish.sh.
FROM alpine:3
COPY rayno /rayno
# A CRLF checkout would break the script on Linux.
RUN sed -i 's/\r$//' /rayno && chmod 755 /rayno
# Copy, then rename: the old menu stays in place until the new one is complete.
CMD ["sh", "-c", "[ -d /out ] || { echo 'Add: -v /usr/local/bin:/out' >&2; exit 1; }; cp -p /rayno /out/.rayno.new && mv -f /out/.rayno.new /out/rayno && echo 'The Rayno menu is installed. Open it with: sudo rayno'"]
