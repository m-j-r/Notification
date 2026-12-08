SPOON      := Notification.spoon2
HELPER     := $(SPOON)/helper/vnode_watch
SPOONS_DIR ?= $(HOME)/.config/Hammerspoon2/Spoons

.PHONY: all helper install clean

all: helper

helper: $(HELPER)

$(HELPER): $(SPOON)/helper/vnode_watch.swift
	swiftc -O $< -o $@

install: helper
	mkdir -p $(SPOONS_DIR)
	rsync -a --delete --exclude helper/vnode_watch.dSYM $(SPOON)/ $(SPOONS_DIR)/$(SPOON)/

clean:
	rm -f $(HELPER)
