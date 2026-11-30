package com.duriancare.cultivation.service;

import com.duriancare.cultivation.domain.CultivationSeason;
import com.duriancare.cultivation.domain.HarvestBatch;
import com.duriancare.cultivation.domain.HarvestBatchStatus;
import com.duriancare.cultivation.domain.TreeYieldObservation;
import com.duriancare.cultivation.domain.YieldForecastSetting;
import com.duriancare.cultivation.repository.CultivationSeasonRepository;
import com.duriancare.cultivation.repository.HarvestBatchRepository;
import com.duriancare.cultivation.repository.TreeYieldObservationRepository;
import com.duriancare.cultivation.repository.YieldForecastSettingRepository;
import com.duriancare.cultivation.security.CultivationAccessGuard;
import com.duriancare.cultivation.security.CultivationActor;
import com.duriancare.cultivation.security.FarmAccessClient;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;

/**
 * Season yield forecast for one zone: latest fruit count per tree x average fruit weight, compared with the
 * actual harvest of earlier seasons of the same zone. Demo-synthetic lots never count as actual history.
 */
@Service
public class YieldForecastService {
    private static final ZoneId VIETNAM = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final BigDecimal MAX_WEIGHT_KG = new BigDecimal("15");

    private final CultivationSeasonRepository seasons;
    private final HarvestBatchRepository batches;
    private final TreeYieldObservationRepository observations;
    private final YieldForecastSettingRepository settings;
    private final CultivationAccessGuard guard;
    private final FarmAccessClient farms;

    public YieldForecastService(CultivationSeasonRepository seasons, HarvestBatchRepository batches,
            TreeYieldObservationRepository observations, YieldForecastSettingRepository settings,
            CultivationAccessGuard guard, FarmAccessClient farms) {
        this.seasons = seasons;
        this.batches = batches;
        this.observations = observations;
        this.settings = settings;
        this.guard = guard;
        this.farms = farms;
    }

    public record ObservationRequest(Integer fruitCount, BigDecimal averageFruitWeightKgOverride, Instant observedAt,
            String note) {
    }

    public record SettingsRequest(BigDecimal defaultAverageFruitWeightKg, BigDecimal expectedPricePerKg,
            String currencyCode) {
    }

    public record TreeForecast(String treeId, String treeCode, Integer fruitCount, BigDecimal averageFruitWeightKgUsed,
            String averageWeightSource, BigDecimal estimatedYieldKg, Instant lastObservedAt, boolean forecastable) {
    }

    public record Forecast(String seasonId, String zoneId, int totalTrees, int observedTrees, int unobservedTrees,
            int unforecastableObservedTrees, int forecastableTrees, long totalFruitCount, BigDecimal estimatedYieldKg,
            BigDecimal defaultAverageFruitWeightKg, BigDecimal expectedPricePerKg, String currencyCode,
            BigDecimal estimatedRevenue, BigDecimal estimatedProfit, boolean historyAvailable,
            BigDecimal previousSeasonActualYieldKg, BigDecimal historicalAverageYieldKg,
            BigDecimal historicalAverageFruitWeightKg, BigDecimal suggestedAverageFruitWeightKg,
            BigDecimal differenceFromHistoricalAveragePercent, List<TreeForecast> trees) {
    }

    public record SeasonHistory(String seasonId, String seasonName, String zoneId, Long actualFruitCount,
            BigDecimal actualYieldKg, BigDecimal actualAverageFruitWeightKg, BigDecimal actualAverageSellingPricePerKg,
            BigDecimal actualRevenue, LocalDate finalHarvestDate, String dataType) {
    }

    public TreeYieldObservation record(CultivationActor actor, String seasonId, String treeId, String zoneId,
            ObservationRequest request) {
        CultivationSeason season = seasonInZone(seasonId, zoneId);
        guard.requireUpdate(actor, "TreeYieldObservation", treeId, season.farmId(), season.plotId());
        if (request == null || request.fruitCount() == null || request.fruitCount() < 0 || request.fruitCount() > 2000) {
            throw new IllegalArgumentException("Số trái phải là số nguyên từ 0 đến 2000");
        }
        validWeight(request.averageFruitWeightKgOverride());
        boolean inZone = farms.listZoneTrees(actor, zoneId).stream().anyMatch(tree -> treeId.equals(tree.id()));
        if (!inZone) throw new NoSuchElementException("Cây không thuộc khu canh tác này");
        Instant now = Instant.now();
        Instant observedAt = request.observedAt() == null ? now : request.observedAt();
        if (observedAt.isAfter(now.plusSeconds(300))) throw new IllegalArgumentException("Ngày ghi nhận không được ở tương lai");
        return observations.save(new TreeYieldObservation(UUID.randomUUID().toString(), treeId, season.farmId(),
                zoneId, seasonId, request.fruitCount(), request.averageFruitWeightKgOverride(), observedAt,
                actor.userId(), blankToNull(request.note()), now, now));
    }

    public List<TreeYieldObservation> listForTree(CultivationActor actor, String seasonId, String treeId) {
        CultivationSeason season = seasons.findById(seasonId).orElseThrow(() -> new NoSuchElementException("Không tìm thấy mùa vụ"));
        guard.requireView(actor, "TreeYieldObservation", treeId, season.farmId(), season.plotId());
        return observations.findBySeasonIdAndTreeIdOrderByObservedAtDesc(seasonId, treeId);
    }

    public YieldForecastSetting updateSettings(CultivationActor actor, String seasonId, String zoneId, SettingsRequest request) {
        CultivationSeason season = seasonInZone(seasonId, zoneId);
        guard.requireUpdate(actor, "YieldForecastSetting", seasonId, season.farmId(), season.plotId());
        validWeight(request.defaultAverageFruitWeightKg());
        if (request.expectedPricePerKg() != null && request.expectedPricePerKg().signum() < 0) {
            throw new IllegalArgumentException("Giá dự kiến không được âm");
        }
        String currency = request.currencyCode() == null || request.currencyCode().isBlank() ? "VND"
                : request.currencyCode().trim().toUpperCase();
        return settings.save(new YieldForecastSetting(YieldForecastSetting.idOf(seasonId, zoneId), seasonId, zoneId,
                request.defaultAverageFruitWeightKg(), request.expectedPricePerKg(), currency, actor.userId(), Instant.now()));
    }

    public Forecast forecast(CultivationActor actor, String seasonId, String zoneId) {
        CultivationSeason season = seasonInZone(seasonId, zoneId);
        guard.requireView(actor, "YieldForecast", seasonId, season.farmId(), season.plotId());
        YieldForecastSetting setting = settings.findById(YieldForecastSetting.idOf(seasonId, zoneId)).orElse(null);
        BigDecimal defaultWeight = setting == null ? null : setting.defaultAverageFruitWeightKg();
        BigDecimal price = setting == null ? null : setting.expectedPricePerKg();
        String currency = setting == null || setting.currencyCode() == null ? "VND" : setting.currencyCode();

        Map<String, TreeYieldObservation> latest = new LinkedHashMap<>();
        for (TreeYieldObservation observation : observations.findBySeasonIdAndZoneIdOrderByObservedAtDesc(seasonId, zoneId)) {
            latest.putIfAbsent(observation.treeId(), observation);
        }
        List<TreeForecast> trees = new ArrayList<>();
        int observed = 0, forecastable = 0, unforecastable = 0;
        long fruits = 0;
        BigDecimal yieldKg = BigDecimal.ZERO;
        for (FarmAccessClient.ZoneTree tree : farms.listZoneTrees(actor, zoneId)) {
            TreeYieldObservation observation = latest.get(tree.id());
            if (observation == null) {
                trees.add(new TreeForecast(tree.id(), tree.treeCode(), null, null, null, null, null, false));
                continue;
            }
            observed++;
            fruits += observation.fruitCount();
            BigDecimal weight = observation.averageFruitWeightKgOverride() != null ? observation.averageFruitWeightKgOverride() : defaultWeight;
            String source = observation.averageFruitWeightKgOverride() != null ? "TREE_OVERRIDE" : defaultWeight != null ? "ZONE_DEFAULT" : null;
            BigDecimal estimate = weight == null ? null : weight.multiply(BigDecimal.valueOf(observation.fruitCount())).setScale(2, RoundingMode.HALF_UP);
            if (estimate == null) unforecastable++;
            else { forecastable++; yieldKg = yieldKg.add(estimate); }
            trees.add(new TreeForecast(tree.id(), tree.treeCode(), observation.fruitCount(), weight, source, estimate,
                    observation.observedAt(), estimate != null));
        }

        List<SeasonHistory> history = history(season);
        SeasonHistory previous = history.isEmpty() ? null : history.get(0);
        List<BigDecimal> actualYields = history.stream().map(SeasonHistory::actualYieldKg).filter(Objects::nonNull).toList();
        List<BigDecimal> actualWeights = history.stream().map(SeasonHistory::actualAverageFruitWeightKg).filter(Objects::nonNull).toList();
        BigDecimal averageYield = average(actualYields);
        BigDecimal averageWeight = average(actualWeights);
        BigDecimal suggestedWeight = previous != null && previous.actualAverageFruitWeightKg() != null
                ? previous.actualAverageFruitWeightKg() : averageWeight;
        BigDecimal difference = averageYield == null || averageYield.signum() == 0 || forecastable == 0 ? null
                : yieldKg.subtract(averageYield).multiply(BigDecimal.valueOf(100)).divide(averageYield, 1, RoundingMode.HALF_UP);
        BigDecimal revenue = price == null || forecastable == 0 ? null : yieldKg.multiply(price).setScale(0, RoundingMode.HALF_UP);
        int totalTrees = trees.size();
        return new Forecast(seasonId, zoneId, totalTrees, observed, totalTrees - observed, unforecastable, forecastable,
                fruits, yieldKg, defaultWeight, price, currency, revenue, null, !history.isEmpty(),
                previous == null ? null : previous.actualYieldKg(), averageYield, averageWeight, suggestedWeight, difference, trees);
    }

    public List<SeasonHistory> history(CultivationActor actor, String seasonId, String zoneId) {
        CultivationSeason season = seasonInZone(seasonId, zoneId);
        guard.requireView(actor, "YieldHistory", seasonId, season.farmId(), season.plotId());
        return history(season);
    }

    /** Earlier seasons of the same zone that have ended, newest first, with their recorded harvest. */
    private List<SeasonHistory> history(CultivationSeason current) {
        LocalDate today = LocalDate.now(VIETNAM);
        List<SeasonHistory> result = new ArrayList<>();
        for (CultivationSeason season : seasons.findByFarmIdAndPlotIdOrderByStartDateDesc(current.farmId(), current.plotId())) {
            if (season.id().equals(current.id())) continue;
            if (season.endDate() == null || !season.endDate().isBefore(today)) continue;
            if (current.startDate() != null && season.startDate() != null && !season.startDate().isBefore(current.startDate())) continue;
            List<HarvestBatch> lots = batches.findByCultivationSeasonId(season.id()).stream()
                    .filter(lot -> lot.status() == HarvestBatchStatus.HARVESTED && !"DEMO_SYNTHETIC".equals(lot.dataOrigin()))
                    .filter(lot -> lot.quantity() != null && "KG".equalsIgnoreCase(lot.quantityUnit()))
                    .toList();
            BigDecimal kg = lots.isEmpty() ? null : lots.stream().map(HarvestBatch::quantity).reduce(BigDecimal.ZERO, BigDecimal::add);
            LocalDate lastHarvest = lots.stream().map(HarvestBatch::harvestedAt).filter(Objects::nonNull)
                    .map(at -> at.atZone(VIETNAM).toLocalDate()).max(LocalDate::compareTo).orElse(null);
            Long fruitCount = null;
            BigDecimal kgPerFruit = null;
            Map<String, TreeYieldObservation> latest = new LinkedHashMap<>();
            for (TreeYieldObservation observation : observations.findBySeasonIdAndZoneIdOrderByObservedAtDesc(season.id(), current.plotId())) {
                latest.putIfAbsent(observation.treeId(), observation);
            }
            if (!latest.isEmpty()) {
                fruitCount = latest.values().stream().mapToLong(TreeYieldObservation::fruitCount).sum();
                if (kg != null && fruitCount > 0) kgPerFruit = kg.divide(BigDecimal.valueOf(fruitCount), 2, RoundingMode.HALF_UP);
            }
            result.add(new SeasonHistory(season.id(), season.name(), current.plotId(), fruitCount, kg, kgPerFruit, null, null,
                    lastHarvest, "ACTUAL"));
        }
        return result;
    }

    private CultivationSeason seasonInZone(String seasonId, String zoneId) {
        CultivationSeason season = seasons.findById(seasonId).orElseThrow(() -> new NoSuchElementException("Không tìm thấy mùa vụ"));
        if (zoneId == null || !zoneId.equals(season.plotId())) throw new IllegalArgumentException("Mùa vụ không thuộc khu canh tác này");
        return season;
    }

    private static void validWeight(BigDecimal weight) {
        if (weight != null && (weight.signum() <= 0 || weight.compareTo(MAX_WEIGHT_KG) > 0)) {
            throw new IllegalArgumentException("Khối lượng trung bình phải lớn hơn 0 và không quá 15 kg/trái");
        }
    }

    private static BigDecimal average(List<BigDecimal> values) {
        if (values.isEmpty()) return null;
        return values.stream().reduce(BigDecimal.ZERO, BigDecimal::add).divide(BigDecimal.valueOf(values.size()), 2, RoundingMode.HALF_UP);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
