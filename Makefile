UUID = owly@yuelinxin.github.io
BUNDLE = $(UUID).shell-extension.zip

.PHONY: pack install test
pack:
	gnome-extensions pack --force --extra-source=transfer.js --extra-source=owlyOutput.js --extra-source=icons --extra-source=LICENSE .

install: pack
	gnome-extensions install --force $(BUNDLE)

test:
	gjs -m tests/transfer.js
