APP_NAME := MonoMD
BUNDLE_ID := com.joaooliveira.monomd
TAURI_APP := src-tauri/target/release/bundle/macos/$(APP_NAME).app
CODESIGN_IDENTITY ?= $(shell security find-identity -v -p codesigning 2>/dev/null | grep -E "Developer ID Application|Apple Development" | head -n 1 | awk -F'"' '{print $$2}')
ifeq ($(strip $(CODESIGN_IDENTITY)),)
	CODESIGN_IDENTITY := -
endif

.PHONY: dev test lint build install install-bundle uninstall

dev:
	npx tauri dev

test:
	npm test
	cd src-tauri && cargo test

lint:
	npm run typecheck
	cd src-tauri && cargo clippy --all-targets -- -D warnings

build:
	npx tauri build --bundles app

install: build install-bundle

install-bundle:
	@if [ "$(CODESIGN_IDENTITY)" = "-" ]; then \
		echo "WARNING: No Apple Development / Developer ID signing identity found; falling back to ad-hoc signing (macOS TCC may re-prompt for folder permissions)."; \
	fi
	@echo "Installing $(APP_NAME).app cleanly to /Applications..."
	-pkill -x "$(APP_NAME)" 2>/dev/null || true
	rm -rf "/Applications/$(APP_NAME).app" "$(HOME)/Applications/$(APP_NAME).app"
	rm -rf "$(HOME)/Library/Caches/$(BUNDLE_ID)"
	cp -R "$(TAURI_APP)" "/Applications/$(APP_NAME).app"
	rm -rf "$(TAURI_APP)"
	@echo "Signing /Applications/$(APP_NAME).app with $(CODESIGN_IDENTITY)..."
	codesign --force --deep --timestamp=none --sign "$(CODESIGN_IDENTITY)" "/Applications/$(APP_NAME).app"
	codesign --verify --deep --strict --verbose=1 "/Applications/$(APP_NAME).app"
	/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "/Applications/$(APP_NAME).app"
	@echo "Installed /Applications/$(APP_NAME).app"

uninstall:
	-pkill -x "$(APP_NAME)" 2>/dev/null || true
	rm -rf "/Applications/$(APP_NAME).app" "$(HOME)/Applications/$(APP_NAME).app"
	rm -rf "$(HOME)/Library/Caches/$(BUNDLE_ID)"
