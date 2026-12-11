import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexto/ContextoAutenticacao.jsx';
import { useToast } from '../contexto/ContextoNotificacoes.jsx';

// Contas de demonstração (as mesmas do README), para quem quer conhecer o
// sistema sem criar conta. A API bloqueia a troca de senha delas.
const CONTAS_DEMO = {
  cliente: { email: 'demo.cliente@fideli.com', senha: '123456' },
  dono: { email: 'demo.dono@fideli.com', senha: '123456' },
};

export default function Inicio() {
  const { login } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [entrando, setEntrando] = useState(false);

  async function entrar(emailLogin, senhaLogin) {
    setEntrando(true);
    try {
      const user = await login(emailLogin, senhaLogin);
      navigate(user.role === 'dono' ? '/dono' : '/cliente');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setEntrando(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    entrar(email, senha);
  }

  function entrarComoVisitante(papel) {
    const conta = CONTAS_DEMO[papel];
    entrar(conta.email, conta.senha);
  }

  return (
    <div className="home-screen">
      <div className="home-logo">
        <div className="mark">FIDELI+</div>
        <div className="tagline">Fidelização inteligente para o seu negócio</div>
      </div>
      <div className="home-card">
        <h2>Entrar</h2>
        <p>Acesse com seu e-mail e senha.</p>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>E-mail</label>
            <input
              type="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label>Senha</label>
            <input
              type="password"
              className="input"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              required
            />
          </div>
          <button className="btn btn-primary btn-block" disabled={entrando}>
            {entrando ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 16, fontSize: 13 }}>
          <Link to="/recuperar-senha">Esqueci minha senha</Link>
          <Link to="/cadastro">Criar conta</Link>
        </div>

        <div style={{ borderTop: '1px solid var(--gray-100)', marginTop: 20, paddingTop: 16 }}>
          <p style={{ marginBottom: 12 }}>Só quer conhecer? Entre como visitante, sem cadastro:</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              disabled={entrando}
              onClick={() => entrarComoVisitante('cliente')}
            >
              Visitante: Cliente
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: 1 }}
              disabled={entrando}
              onClick={() => entrarComoVisitante('dono')}
            >
              Visitante: Dono
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
