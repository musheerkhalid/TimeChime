import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatTimeOfDay } from '../core/timeSlotMapper';
import type { TimeFormat, TimeOfDay } from '../core/types';
import type { ThemeColors } from '../theme/colors';

interface TimePickerModalProps {
  visible: boolean;
  title: string;
  initialTime: TimeOfDay;
  timeFormat: TimeFormat;
  colors: ThemeColors;
  onCancel: () => void;
  onConfirm: (time: TimeOfDay) => void;
}

const QUARTER_MINUTES = [0, 15, 30, 45];

export function TimePickerModal({
  visible,
  title,
  initialTime,
  timeFormat,
  colors,
  onCancel,
  onConfirm,
}: TimePickerModalProps) {
  const [hour, setHour] = useState(initialTime.hour);
  const [minute, setMinute] = useState(initialTime.minute);

  useEffect(() => {
    if (visible) {
      setHour(initialTime.hour);
      setMinute(initialTime.minute);
    }
  }, [visible, initialTime.hour, initialTime.minute]);

  const adjustHour = (delta: number) => {
    setHour((prev) => ((prev + delta) % 24 + 24) % 24);
  };

  const adjustMinute = (delta: number) => {
    setMinute((prev) => ((prev + delta) % 60 + 60) % 60);
  };

  const currentValue: TimeOfDay = { hour, minute };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.cardBackground, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={[styles.previewTime, { color: colors.accent }]}>
            {formatTimeOfDay(currentValue, timeFormat)}
          </Text>
          {timeFormat === '12h' && (
            <Text style={[styles.subPreview, { color: colors.textMuted }]}>
              24-hour: {formatTimeOfDay(currentValue, '24h')}
            </Text>
          )}

          <View style={styles.steppersRow}>
            <View style={styles.stepperCol}>
              <Text style={[styles.stepperLabel, { color: colors.textSecondary }]}>Hour</Text>
              <View style={styles.stepperButtons}>
                <Pressable
                  onPress={() => adjustHour(-1)}
                  style={[
                    styles.stepBtn,
                    { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                  ]}
                  accessibilityLabel="Decrease hour"
                >
                  <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>-</Text>
                </Pressable>
                <Text style={[styles.stepValue, { color: colors.textPrimary }]}>
                  {String(hour).padStart(2, '0')}
                </Text>
                <Pressable
                  onPress={() => adjustHour(1)}
                  style={[
                    styles.stepBtn,
                    { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                  ]}
                  accessibilityLabel="Increase hour"
                >
                  <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>+</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.stepperCol}>
              <Text style={[styles.stepperLabel, { color: colors.textSecondary }]}>Minute</Text>
              <View style={styles.stepperButtons}>
                <Pressable
                  onPress={() => adjustMinute(-1)}
                  style={[
                    styles.stepBtn,
                    { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                  ]}
                  accessibilityLabel="Decrease minute"
                >
                  <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>-</Text>
                </Pressable>
                <Text style={[styles.stepValue, { color: colors.textPrimary }]}>
                  {String(minute).padStart(2, '0')}
                </Text>
                <Pressable
                  onPress={() => adjustMinute(1)}
                  style={[
                    styles.stepBtn,
                    { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
                  ]}
                  accessibilityLabel="Increase minute"
                >
                  <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>+</Text>
                </Pressable>
              </View>
            </View>
          </View>

          <Text style={[styles.quickLabel, { color: colors.textSecondary }]}>Quick Minutes</Text>
          <View style={styles.quickRow}>
            {QUARTER_MINUTES.map((q) => {
              const selected = minute === q;
              return (
                <Pressable
                  key={q}
                  onPress={() => setMinute(q)}
                  style={[
                    styles.quickChip,
                    {
                      backgroundColor: selected ? colors.accent : colors.surfaceBackground,
                      borderColor: selected ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickChipText,
                      { color: selected ? colors.accentForeground : colors.textPrimary },
                    ]}
                  >
                    :{String(q).padStart(2, '0')}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              onPress={onCancel}
              style={[
                styles.actionBtn,
                { backgroundColor: colors.surfaceBackground, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.actionBtnText, { color: colors.textSecondary }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => onConfirm(currentValue)}
              style={[
                styles.actionBtn,
                { backgroundColor: colors.accent, borderColor: colors.accent },
              ]}
            >
              <Text style={[styles.actionBtnText, { color: colors.accentForeground }]}>Apply</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 14,
    borderWidth: 1,
    padding: 20,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  previewTime: {
    fontSize: 30,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 8,
  },
  subPreview: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 2,
  },
  steppersRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 18,
  },
  stepperCol: {
    flex: 1,
    alignItems: 'center',
  },
  stepperLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 8,
  },
  stepperButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: {
    fontSize: 20,
    fontWeight: '600',
  },
  stepValue: {
    fontSize: 20,
    fontWeight: '700',
    minWidth: 30,
    textAlign: 'center',
  },
  quickLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 18,
    marginBottom: 8,
  },
  quickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  quickChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  quickChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  actionBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
