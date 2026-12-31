import * as Clipboard from 'expo-clipboard'
import { Check, Copy } from 'lucide-react-native'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Animated, { useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated'

import { columnName, columnWidths, rowLines, type Sheet } from '@openchat/chat-core/workbook'

import { useColors, type Colors } from '@/theme'

/** A line of a cell, and what a row is taller than its lines by. */
const LINE = 18
const PAD = 14
/** A cell wraps onto this many lines at most; a tap shows the whole of it. */
const MAX_LINES = 6
/** Columns past this are left out: every one is drawn in every row in view. */
const MAX_COLUMNS = 100

interface Cell {
  row: number
  column: number
}

/**
 * An Excel file's sheets, or a CSV file, as a grid (the web's SheetView): the
 * sheets as tabs, the columns lettered in a row that stays at the top, the rows
 * numbered in a column that stays at the side, and only the rows in view drawn.
 * A tap on a cell shows the whole of it at the foot, to read and copy.
 */
export function SheetGrid({ sheets }: { sheets: Sheet[] }) {
  const { t } = useTranslation()
  const colors = useColors()
  const [index, setIndex] = useState(0)
  const sheet = sheets[Math.min(index, sheets.length - 1)]
  if (!sheet) return <Text style={[styles.note, { color: colors.text3 }]}>{t('chat.file.sheet-empty')}</Text>
  return (
    <View style={styles.fill}>
      {sheets.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabStrip} contentContainerStyle={styles.tabs} accessibilityRole="tablist" accessibilityLabel={t('chat.file.sheets')}>
          {sheets.map((each, i) => (
            <Pressable
              key={i}
              onPress={() => setIndex(i)}
              accessibilityRole="tab"
              accessibilityState={{ selected: each === sheet }}
              style={styles.tabTouch}
            >
              <Text style={[styles.tab, { color: each === sheet ? colors.text : colors.text2, backgroundColor: each === sheet ? colors.field : 'transparent' }]} numberOfLines={1}>
                {each.name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {sheet.rows.length === 0 ? (
        <Text style={[styles.note, { color: colors.text3 }]}>{t('chat.file.sheet-empty')}</Text>
      ) : (
        <Grid key={index} rows={sheet.rows} />
      )}
    </View>
  )
}

function Grid({ rows }: { rows: string[][] }) {
  const { t } = useTranslation()
  const colors = useColors()
  const { fontScale } = useWindowDimensions()
  const [selected, setSelected] = useState<Cell | null>(null)
  const [copied, setCopied] = useState(false)
  const across = useSharedValue(0)
  const onScroll = useAnimatedScrollHandler((event) => {
    across.value = event.contentOffset.x
  })

  const measured = useMemo(() => columnWidths(rows), [rows])
  const widths = useMemo(() => measured.slice(0, MAX_COLUMNS).map((width) => Math.round(width * fontScale)), [measured, fontScale])
  const numbers = Math.round(Math.max(40, String(rows.length).length * 8 + 18) * fontScale)
  const total = widths.reduce((sum, width) => sum + width, numbers)
  // Where each row stands, worked out once so a list can jump to any of them.
  const layout = useMemo(
    () =>
      rowLines(rows, measured, MAX_LINES).reduce<{ lines: number; offset: number; length: number }[]>((all, lines) => {
        const last = all.at(-1)
        all.push({ lines, offset: last ? last.offset + last.length : 0, length: Math.round(lines * LINE * fontScale + PAD) })
        return all
      }, []),
    [rows, measured, fontScale],
  )
  const value = selected ? (rows[selected.row]?.[selected.column] ?? '') : ''

  return (
    <View style={styles.fill}>
      {measured.length > MAX_COLUMNS ? (
        <Text style={[styles.cut, { color: colors.text3 }]}>{t('mobile.file.columns-cut', { count: MAX_COLUMNS })}</Text>
      ) : null}
      <Animated.ScrollView horizontal onScroll={onScroll} scrollEventThrottle={16} nestedScrollEnabled>
        <View style={{ width: total }}>
          <View style={[styles.row, { backgroundColor: colors.panel }]}>
            <Frozen across={across} width={numbers} colors={colors} />
            {widths.map((width, i) => (
              <View key={i} style={[styles.cell, styles.letter, { width, borderColor: colors.line }]}>
                <Text style={[styles.head, { color: colors.text2 }]}>{columnName(i)}</Text>
              </View>
            ))}
          </View>
          <FlatList
            data={rows}
            keyExtractor={(_, i) => String(i)}
            extraData={selected}
            initialNumToRender={24}
            windowSize={7}
            getItemLayout={(_, i) => ({ length: layout[i]?.length ?? 0, offset: layout[i]?.offset ?? 0, index: i })}
            renderItem={({ item, index }) => (
              <Row
                cells={item}
                index={index}
                widths={widths}
                numbers={numbers}
                height={layout[index]!.length}
                lines={layout[index]!.lines}
                selected={selected?.row === index ? selected.column : null}
                across={across}
                colors={colors}
                onSelect={setSelected}
              />
            )}
          />
        </View>
      </Animated.ScrollView>
      {selected ? (
        <View style={[styles.detail, { borderTopColor: colors.line }]}>
          <Text style={[styles.head, styles.name, { color: colors.text3 }]}>
            {columnName(selected.column)}
            {selected.row + 1}
          </Text>
          <ScrollView style={styles.value}>
            <Text style={[styles.text, { color: colors.text }]} selectable>
              {value}
            </Text>
          </ScrollView>
          <Pressable
            style={styles.copy}
            disabled={!value}
            accessibilityRole="button"
            accessibilityLabel={t('chat.file.copy-text')}
            onPress={() =>
              void Clipboard.setStringAsync(value).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
            }
          >
            {copied ? <Check size={18} color={colors.text2} /> : <Copy size={18} color={value ? colors.text2 : colors.text3} />}
          </Pressable>
        </View>
      ) : null}
    </View>
  )
}

/** The column of row numbers, moved back by as far as the grid has gone across. */
function Frozen({ across, width, colors, label }: { across: SharedValue<number>; width: number; colors: Colors; label?: number }) {
  const stay = useAnimatedStyle(() => ({ transform: [{ translateX: across.value }] }))
  return (
    <Animated.View style={[styles.cell, styles.number, { width, backgroundColor: colors.panel, borderColor: colors.line }, stay]}>
      {label === undefined ? null : <Text style={[styles.head, { color: colors.text3 }]}>{label}</Text>}
    </Animated.View>
  )
}

const Row = memo(function Row({
  cells,
  index,
  widths,
  numbers,
  height,
  lines,
  selected,
  across,
  colors,
  onSelect,
}: {
  cells: string[]
  index: number
  widths: number[]
  numbers: number
  height: number
  lines: number
  selected: number | null
  across: SharedValue<number>
  colors: Colors
  onSelect: (cell: Cell) => void
}) {
  return (
    <View style={[styles.row, { height }]}>
      <Frozen across={across} width={numbers} colors={colors} label={index + 1} />
      {widths.map((width, column) => (
        <Pressable
          key={column}
          onPress={() => onSelect({ row: index, column })}
          style={[styles.cell, { width, borderColor: colors.line, backgroundColor: selected === column ? colors.press : 'transparent' }]}
        >
          {cells[column] ? (
            <Text style={[styles.text, { color: colors.text }]} numberOfLines={lines}>
              {cells[column]}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  )
})

const styles = StyleSheet.create({
  fill: { flex: 1 },
  note: { padding: 24, textAlign: 'center', fontSize: 14 },
  tabStrip: { flexGrow: 0 },
  tabs: { paddingHorizontal: 12, gap: 4 },
  tabTouch: { minHeight: 44, justifyContent: 'center' },
  tab: { maxWidth: 180, fontSize: 14, fontWeight: '500', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, overflow: 'hidden' },
  cut: { fontSize: 12, paddingHorizontal: 16, paddingBottom: 6 },
  row: { flexDirection: 'row' },
  cell: { justifyContent: 'center', paddingHorizontal: 10, borderRightWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth },
  letter: { alignItems: 'center', minHeight: 32 },
  number: { alignItems: 'center', paddingHorizontal: 4, zIndex: 1 },
  head: { fontSize: 12, fontWeight: '500' },
  text: { fontSize: 13, lineHeight: 18 },
  detail: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingLeft: 16, paddingRight: 4, borderTopWidth: StyleSheet.hairlineWidth },
  name: { paddingTop: 15, minWidth: 30 },
  value: { flex: 1, maxHeight: 96, marginVertical: 12 },
  copy: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
