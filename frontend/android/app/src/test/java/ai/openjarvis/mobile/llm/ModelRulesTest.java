package ai.openjarvis.mobile.llm;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Test;

public class ModelRulesTest {

    @Test
    public void onlyPlainGgufNamesReachTheDisk() {
        assertEquals("Qwen3.5-2B-Q4_K_M.gguf", ModelStore.requireSafeName("Qwen3.5-2B-Q4_K_M.gguf"));
        for (String bad : new String[] { null, "", "../x.gguf", "a/b.gguf", ".x.gguf", "x.bin", "x y.gguf", "x.gguf/.." }) {
            assertThrows(String.valueOf(bad), IllegalArgumentException.class, () -> ModelStore.requireSafeName(bad));
        }
    }

    @Test
    public void importedNamesAreAlwaysAccepted() {
        for (String name : new String[] { null, "Modelo Ação (v2).gguf", "../../etc.GGUF", "...", "x".repeat(400) }) {
            ModelStore.requireSafeName(ModelStore.safeName(name));
        }
        assertEquals("Qwen-2B.gguf", ModelStore.safeName("Qwen-2B.gguf"));
    }

    @Test
    public void usesTheFastCoresOnly() {
        // Exynos 2400e: 1 prime, 5 performance and 4 efficiency cores.
        assertEquals(6, LocalEngine.threadCount(new long[] { 1950, 1950, 1950, 1950, 2600, 2600, 2600, 2900, 2900, 3100 }));
        assertEquals(2, LocalEngine.threadCount(new long[] { 1800, 1800, 1800, 1800, 1800, 1800, 2200, 2200 }));
        assertEquals(4, LocalEngine.threadCount(new long[] { 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000 }));
        assertEquals(2, LocalEngine.threadCount(new long[] { 1500, 1500 }));
    }
}
