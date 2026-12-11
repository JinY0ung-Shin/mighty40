# mighty_host 빌드 (Linux/g++). WASM 빌드는 Makefile.wasm 참고.
CXX      ?= g++
CXXFLAGS ?= -std=c++17 -O2 -g -pthread -Wall -Wno-sign-compare -Wno-unused -Wno-parentheses -Wno-reorder -Wno-misleading-indentation -Wno-format-security
INCS      = -Icompat -Isrc -Ihost -MMD -MP
BUILD     = build/obj

CORE_SRC  = Card Rule State MFSM MFSM_AISupp MFSM_Event MFSM_Server Msg PlayerDummy MaiBSW PlayerMai
HOST_SRC  = main players snapshot
CORE_OBJ  = $(addprefix $(BUILD)/,$(addsuffix .o,$(CORE_SRC))) $(BUILD)/compat.o
HOST_OBJ  = $(addprefix $(BUILD)/h_,$(addsuffix .o,$(HOST_SRC)))

all: build/mighty_host

build/mighty_host: $(CORE_OBJ) $(HOST_OBJ)
	$(CXX) $(CXXFLAGS) -o $@ $^

$(BUILD)/%.o: src/%.cpp | $(BUILD)
	$(CXX) $(CXXFLAGS) $(INCS) $(EXTRA) -c $< -o $@
$(BUILD)/compat.o: compat/compat.cpp | $(BUILD)
	$(CXX) $(CXXFLAGS) $(INCS) $(EXTRA) -c $< -o $@
$(BUILD)/h_%.o: host/%.cpp host/hostlib.h | $(BUILD)
	$(CXX) $(CXXFLAGS) $(INCS) $(EXTRA) -c $< -o $@
$(BUILD):
	mkdir -p $(BUILD)

# ASSERT 를 stderr 에 기록하는 디버그 빌드 (원본의 Debug 검사 재현용)
asserts:
	$(MAKE) EXTRA="-DMIGHTY_ASSERT_LOG" BUILD=build/obj_assert build/mighty_host_assert
build/mighty_host_assert: $(addprefix build/obj_assert/,$(addsuffix .o,$(CORE_SRC))) build/obj_assert/compat.o $(addprefix build/obj_assert/h_,$(addsuffix .o,$(HOST_SRC)))
	$(CXX) $(CXXFLAGS) -o $@ $^

clean:
	rm -rf build
.PHONY: all clean asserts

-include $(wildcard build/obj/*.d) $(wildcard build/obj_assert/*.d)

# ThreadSanitizer 빌드 (shim/호스트의 스레드 안전성 점검용)
tsan:
	$(MAKE) CXXFLAGS="-std=c++17 -O1 -g -pthread -fsanitize=thread -w" BUILD=build/obj_tsan build/mighty_host_tsan
build/mighty_host_tsan: $(addprefix build/obj_tsan/,$(addsuffix .o,$(CORE_SRC))) build/obj_tsan/compat.o $(addprefix build/obj_tsan/h_,$(addsuffix .o,$(HOST_SRC)))
	$(CXX) $(CXXFLAGS) -o $@ $^
-include $(wildcard build/obj_tsan/*.d)
.PHONY: tsan

# 전체 검증: 골든 회귀 + 사람 좌석 시나리오(ASSERT 로깅 빌드)
test: all asserts
	python3 tests/golden.py
	python3 tests/run_game.py --games 3
	@for m in random hint illegal timeout replace; do python3 tests/play_web.py --mode $$m --greedy --games 2 --host ./build/mighty_host_assert | tail -1 || exit 1; done
	@for r in ')0$$1M&))2K%,C5%' '*0$$1M&))2K%,C5%' '%*$$1M&#)2K%,C5%' '&/$$1M&#)2K%,C5%'; do python3 tests/play_web.py --rule "$$r" --mode hint --greedy --games 2 --host ./build/mighty_host_assert | tail -1 | grep -q OK || { echo FAIL $$r; exit 1; }; done; echo RULES OK
.PHONY: test
