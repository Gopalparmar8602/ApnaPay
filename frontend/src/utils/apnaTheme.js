// Shared ApnaPay Navy / Electric-Blue / Cyan design tokens matching index.css & CustomerGiftCardsPage
export const pageStackStyle = {
  display: 'flex',
  flexDirection: 'column',
  gap: '20px',
  width: '100%'
};

export const heroBannerStyle = {
  background: 'linear-gradient(135deg, #071E3D 0%, #0B1B32 100%)',
  border: '1px solid rgba(0, 213, 255, 0.28)',
  borderRadius: '16px',
  padding: '20px',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '16px'
};

export const cardStyle = {
  background: '#0B1B32',
  border: '1px solid #17385D',
  borderRadius: '16px',
  padding: '20px',
  display: 'flex',
  flexDirection: 'column',
  gap: '14px'
};

export const subCardStyle = {
  background: '#071426',
  border: '1px solid #17385D',
  borderRadius: '12px',
  padding: '14px'
};

export const labelStyle = {
  display: 'block',
  fontSize: '11px',
  fontWeight: '700',
  color: '#A9BDD7',
  textTransform: 'uppercase',
  letterSpacing: '0.4px',
  marginBottom: '6px'
};

export const inputStyle = {
  width: '100%',
  height: '42px',
  background: '#071426',
  border: '1px solid #17385D',
  borderRadius: '10px',
  padding: '0 12px',
  color: '#FFFFFF',
  fontSize: '13.5px',
  fontWeight: '600',
  outline: 'none',
  boxSizing: 'border-box'
};

export const selectStyle = {
  ...inputStyle,
  cursor: 'pointer'
};

export const primaryBtnStyle = (disabled = false) => ({
  width: '100%',
  height: '42px',
  padding: '0 18px',
  borderRadius: '10px',
  border: 'none',
  background: disabled ? 'rgba(8, 123, 255, 0.35)' : 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
  color: '#FFFFFF',
  fontSize: '13.5px',
  fontWeight: '800',
  cursor: disabled ? 'not-allowed' : 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  boxShadow: disabled ? 'none' : '0 4px 16px rgba(0, 168, 255, 0.28)'
});

export const emeraldBtnStyle = (disabled = false) => ({
  ...primaryBtnStyle(disabled),
  background: disabled ? 'rgba(0, 229, 153, 0.35)' : 'linear-gradient(135deg, #00C48C 0%, #00E599 100%)',
  color: '#050D1B',
  boxShadow: disabled ? 'none' : '0 4px 16px rgba(0, 229, 153, 0.25)'
});

export const secondaryBtnStyle = (disabled = false) => ({
  height: '38px',
  padding: '0 14px',
  borderRadius: '10px',
  border: '1px solid #17385D',
  background: '#071426',
  color: '#00D5FF',
  fontSize: '12.5px',
  fontWeight: '700',
  cursor: disabled ? 'not-allowed' : 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px'
});

export const tabBtnStyle = (active) => ({
  padding: '9px 16px',
  borderRadius: '10px',
  border: active ? '1px solid #00D5FF' : '1px solid #17385D',
  background: active ? 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)' : '#071426',
  color: '#FFFFFF',
  fontSize: '13px',
  fontWeight: '700',
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px'
});

export const walletPillStyle = {
  background: '#071426',
  border: '1px solid #17385D',
  borderRadius: '10px',
  padding: '8px 14px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '13px',
  color: '#A9BDD7'
};

export const errorBannerStyle = {
  background: 'rgba(255, 77, 77, 0.12)',
  border: '1px solid rgba(255, 77, 77, 0.38)',
  borderRadius: '12px',
  padding: '14px 16px',
  display: 'flex',
  gap: '10px',
  alignItems: 'flex-start',
  color: '#FCA5A5',
  fontSize: '13px'
};

export const successBannerStyle = {
  background: 'rgba(0, 229, 153, 0.12)',
  border: '1px solid rgba(0, 229, 153, 0.35)',
  borderRadius: '12px',
  padding: '14px 16px',
  display: 'flex',
  gap: '10px',
  alignItems: 'flex-start',
  color: '#D1FAE5',
  fontSize: '13px'
};

export const statusBadgeStyle = (status) => {
  const s = String(status || '').toLowerCase();
  const isOk = s === 'success' || s === 'completed';
  const isBad = s === 'failed' || s === 'cancelled';
  return {
    padding: '3px 9px',
    borderRadius: '999px',
    fontSize: '10.5px',
    fontWeight: '800',
    textTransform: 'uppercase',
    background: isOk ? 'rgba(0, 229, 153, 0.14)' : isBad ? 'rgba(255, 77, 77, 0.14)' : 'rgba(245, 158, 11, 0.14)',
    color: isOk ? '#00E599' : isBad ? '#FF6B6B' : '#F59E0B',
    border: `1px solid ${isOk ? 'rgba(0, 229, 153, 0.35)' : isBad ? 'rgba(255, 77, 77, 0.35)' : 'rgba(245, 158, 11, 0.35)'}`
  };
};
